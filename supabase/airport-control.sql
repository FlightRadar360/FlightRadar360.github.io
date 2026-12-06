create table if not exists public.airport_controllers (
  icao text not null check (icao ~ '^[A-Z0-9]{4}$'),
  position text not null check (position in ('CTR', 'TWR', 'GND')),
  airport_name text not null check (char_length(btrim(airport_name)) between 1 and 120),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  discord_user_id text not null check (discord_user_id ~ '^[0-9]{17,20}$'),
  discord_username text not null check (char_length(btrim(discord_username)) between 1 and 100),
  started_at timestamptz not null default now(),
  primary key (icao, position)
);

create index if not exists airport_controllers_icao_user_idx
  on public.airport_controllers (icao, discord_user_id);

create table if not exists public.airport_controller_queue (
  id bigint generated always as identity primary key,
  icao text not null check (icao ~ '^[A-Z0-9]{4}$'),
  airport_name text not null check (char_length(btrim(airport_name)) between 1 and 120),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  discord_user_id text not null check (discord_user_id ~ '^[0-9]{17,20}$'),
  discord_username text not null check (char_length(btrim(discord_username)) between 1 and 100),
  discord_guild_id text check (discord_guild_id is null or discord_guild_id ~ '^[0-9]{17,20}$'),
  discord_channel_id text check (discord_channel_id is null or discord_channel_id ~ '^[0-9]{17,20}$'),
  queued_at timestamptz not null default now(),
  unique (icao, discord_user_id)
);

create index if not exists airport_controller_queue_order_idx
  on public.airport_controller_queue (icao, queued_at, id);

alter table public.airport_controllers enable row level security;
alter table public.airport_controller_queue enable row level security;

revoke all on public.airport_controllers from public, anon, authenticated;
revoke all on public.airport_controller_queue from public, anon, authenticated;
grant all on public.airport_controllers to service_role;
grant all on public.airport_controller_queue to service_role;
grant usage, select on sequence public.airport_controller_queue_id_seq to service_role;

create or replace function public.assign_airport_controller(
  p_icao text,
  p_discord_user_id text,
  p_discord_username text,
  p_airport_name text,
  p_latitude double precision,
  p_longitude double precision
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_position text;
begin
  select available.position
  into v_position
  from unnest(array['CTR', 'TWR', 'GND']) as available(position)
  where not exists (
    select 1
    from public.airport_controllers current_controller
    where current_controller.icao = p_icao
      and current_controller.position = available.position
  )
  order by array_position(array['CTR', 'TWR', 'GND'], available.position)
  limit 1;

  if v_position is null then
    select current_controller.position
    into v_position
    from public.airport_controllers current_controller
    where current_controller.icao = p_icao
      and (
        select count(*)
        from public.airport_controllers owned_positions
        where owned_positions.icao = p_icao
          and owned_positions.discord_user_id = current_controller.discord_user_id
      ) > 1
    order by
      case current_controller.position
        when 'GND' then 1
        when 'TWR' then 2
        else 3
      end
    limit 1
    for update;
  end if;

  if v_position is null then
    raise exception 'No airport controller position is available';
  end if;

  insert into public.airport_controllers (
    icao,
    position,
    airport_name,
    latitude,
    longitude,
    discord_user_id,
    discord_username,
    started_at
  )
  values (
    p_icao,
    v_position,
    p_airport_name,
    p_latitude,
    p_longitude,
    p_discord_user_id,
    p_discord_username,
    now()
  )
  on conflict (icao, position) do update
  set
    airport_name = excluded.airport_name,
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    discord_user_id = excluded.discord_user_id,
    discord_username = excluded.discord_username,
    started_at = now();

  return v_position;
end;
$$;

create or replace function public.airport_control_online(
  p_icao text,
  p_discord_user_id text,
  p_discord_username text,
  p_airport_name text,
  p_latitude double precision,
  p_longitude double precision,
  p_discord_guild_id text,
  p_discord_channel_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_positions text[];
  v_queue_position integer;
  v_active_users integer;
  v_position text;
begin
  if p_icao !~ '^[A-Z0-9]{4}$'
    or p_discord_user_id !~ '^[0-9]{17,20}$'
    or char_length(btrim(p_discord_username)) not between 1 and 100
    or char_length(btrim(p_airport_name)) not between 1 and 120
    or p_latitude not between -90 and 90
    or p_longitude not between -180 and 180 then
    raise exception 'Invalid airport controller details';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_icao));

  select array_agg(controller.position order by array_position(array['CTR', 'TWR', 'GND'], controller.position))
  into v_positions
  from public.airport_controllers controller
  where controller.icao = p_icao
    and controller.discord_user_id = p_discord_user_id;

  if coalesce(cardinality(v_positions), 0) > 0 then
    update public.airport_controllers controller
    set
      airport_name = btrim(p_airport_name),
      latitude = p_latitude,
      longitude = p_longitude,
      discord_username = btrim(p_discord_username)
    where controller.icao = p_icao
      and controller.discord_user_id = p_discord_user_id;
    return jsonb_build_object('status', 'active', 'positions', v_positions);
  end if;

  if exists (
    select 1
    from public.airport_controller_queue queue_entry
    where queue_entry.icao = p_icao
      and queue_entry.discord_user_id = p_discord_user_id
  ) then
    select count(*) + 1
    into v_queue_position
    from public.airport_controller_queue earlier_entry
    where earlier_entry.icao = p_icao
      and (earlier_entry.queued_at, earlier_entry.id) < (
        select current_entry.queued_at, current_entry.id
        from public.airport_controller_queue current_entry
        where current_entry.icao = p_icao
          and current_entry.discord_user_id = p_discord_user_id
      );
    update public.airport_controller_queue queue_entry
    set
      airport_name = btrim(p_airport_name),
      latitude = p_latitude,
      longitude = p_longitude,
      discord_username = btrim(p_discord_username),
      discord_guild_id = p_discord_guild_id,
      discord_channel_id = p_discord_channel_id
    where queue_entry.icao = p_icao
      and queue_entry.discord_user_id = p_discord_user_id;
    return jsonb_build_object('status', 'queued', 'queue_position', v_queue_position);
  end if;

  select count(*) + 1
  into v_queue_position
  from public.airport_controller_queue queue_entry
  where queue_entry.icao = p_icao;

  select count(distinct controller.discord_user_id)
  into v_active_users
  from public.airport_controllers controller
  where controller.icao = p_icao;

  if v_active_users >= 3 then
    insert into public.airport_controller_queue (
      icao,
      airport_name,
      latitude,
      longitude,
      discord_user_id,
      discord_username,
      discord_guild_id,
      discord_channel_id
    )
    values (
      p_icao,
      btrim(p_airport_name),
      p_latitude,
      p_longitude,
      p_discord_user_id,
      btrim(p_discord_username),
      p_discord_guild_id,
      p_discord_channel_id
    );
    return jsonb_build_object('status', 'queued', 'queue_position', v_queue_position);
  end if;

  select array_agg(controller.position order by array_position(array['CTR', 'TWR', 'GND'], controller.position))
  into v_positions
  from public.airport_controllers controller
  where controller.icao = p_icao;

  if coalesce(cardinality(v_positions), 0) = 0 then
    foreach v_position in array array['CTR', 'TWR', 'GND'] loop
      insert into public.airport_controllers (
        icao,
        position,
        airport_name,
        latitude,
        longitude,
        discord_user_id,
        discord_username
      )
      values (
        p_icao,
        v_position,
        btrim(p_airport_name),
        p_latitude,
        p_longitude,
        p_discord_user_id,
        btrim(p_discord_username)
      );
    end loop;
    return jsonb_build_object('status', 'active', 'positions', array['CTR', 'TWR', 'GND']);
  end if;

  v_position := public.assign_airport_controller(
    p_icao,
    p_discord_user_id,
    btrim(p_discord_username),
    btrim(p_airport_name),
    p_latitude,
    p_longitude
  );
  return jsonb_build_object('status', 'active', 'positions', array[v_position]);
end;
$$;

create or replace function public.airport_control_offline(
  p_icao text,
  p_discord_user_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_positions text[];
  v_remaining public.airport_controllers%rowtype;
  v_next public.airport_controller_queue%rowtype;
  v_active_users integer;
  v_position text;
  v_promoted_position text;
  v_promoted_positions text[];
  v_remaining_controllers jsonb;
begin
  if p_icao !~ '^[A-Z0-9]{4}$' or p_discord_user_id !~ '^[0-9]{17,20}$' then
    raise exception 'Invalid airport controller details';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_icao));

  select array_agg(controller.position order by array_position(array['CTR', 'TWR', 'GND'], controller.position))
  into v_positions
  from public.airport_controllers controller
  where controller.icao = p_icao
    and controller.discord_user_id = p_discord_user_id;

  if coalesce(cardinality(v_positions), 0) > 0 then
    delete from public.airport_controllers controller
    where controller.icao = p_icao
      and controller.discord_user_id = p_discord_user_id;

    select count(distinct controller.discord_user_id)
    into v_active_users
    from public.airport_controllers controller
    where controller.icao = p_icao;

    if v_active_users = 1 then
      select controller.*
      into v_remaining
      from public.airport_controllers controller
      where controller.icao = p_icao
      limit 1;

      foreach v_position in array array['CTR', 'TWR', 'GND'] loop
        insert into public.airport_controllers (
          icao,
          position,
          airport_name,
          latitude,
          longitude,
          discord_user_id,
          discord_username,
          started_at
        )
        values (
          p_icao,
          v_position,
          v_remaining.airport_name,
          v_remaining.latitude,
          v_remaining.longitude,
          v_remaining.discord_user_id,
          v_remaining.discord_username,
          v_remaining.started_at
        )
        on conflict (icao, position) do update
        set
          airport_name = excluded.airport_name,
          latitude = excluded.latitude,
          longitude = excluded.longitude,
          discord_user_id = excluded.discord_user_id,
          discord_username = excluded.discord_username,
          started_at = excluded.started_at;
      end loop;
    end if;

    select queue_entry.*
    into v_next
    from public.airport_controller_queue queue_entry
    where queue_entry.icao = p_icao
    order by queue_entry.queued_at, queue_entry.id
    limit 1
    for update;

    if found then
      delete from public.airport_controller_queue
      where id = v_next.id;

      if v_active_users = 0 then
        foreach v_position in array array['CTR', 'TWR', 'GND'] loop
          insert into public.airport_controllers (
            icao,
            position,
            airport_name,
            latitude,
            longitude,
            discord_user_id,
            discord_username
          )
          values (
            p_icao,
            v_position,
            v_next.airport_name,
            v_next.latitude,
            v_next.longitude,
            v_next.discord_user_id,
            v_next.discord_username
          );
        end loop;
        v_promoted_position := 'CTR';
      else
        v_promoted_position := public.assign_airport_controller(
          p_icao,
          v_next.discord_user_id,
          v_next.discord_username,
          v_next.airport_name,
          v_next.latitude,
          v_next.longitude
        );
      end if;

      select array_agg(controller.position order by array_position(array['CTR', 'TWR', 'GND'], controller.position))
      into v_promoted_positions
      from public.airport_controllers controller
      where controller.icao = p_icao
        and controller.discord_user_id = v_next.discord_user_id;

      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'position', controller.position,
            'discord_username', controller.discord_username
          )
          order by array_position(array['CTR', 'TWR', 'GND'], controller.position)
        ),
        '[]'::jsonb
      )
      into v_remaining_controllers
      from public.airport_controllers controller
      where controller.icao = p_icao;

      return jsonb_build_object(
        'status', 'offline',
        'released_positions', v_positions,
        'controllers', v_remaining_controllers,
        'promoted', jsonb_build_object(
          'discord_user_id', v_next.discord_user_id,
          'discord_username', v_next.discord_username,
          'discord_guild_id', v_next.discord_guild_id,
          'discord_channel_id', v_next.discord_channel_id,
          'position', v_promoted_position,
          'positions', v_promoted_positions
        )
      );
    end if;

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'position', controller.position,
          'discord_username', controller.discord_username
        )
        order by array_position(array['CTR', 'TWR', 'GND'], controller.position)
      ),
      '[]'::jsonb
    )
    into v_remaining_controllers
    from public.airport_controllers controller
    where controller.icao = p_icao;

    return jsonb_build_object(
      'status', 'offline',
      'released_positions', v_positions,
      'controllers', v_remaining_controllers
    );
  end if;

  delete from public.airport_controller_queue queue_entry
  where queue_entry.icao = p_icao
    and queue_entry.discord_user_id = p_discord_user_id;

  if found then
    return jsonb_build_object('status', 'queue_cancelled');
  end if;

  return jsonb_build_object('status', 'not_active');
end;
$$;

revoke all on function public.assign_airport_controller(text, text, text, text, double precision, double precision)
  from public, anon, authenticated;
revoke all on function public.airport_control_online(text, text, text, text, double precision, double precision, text, text)
  from public, anon, authenticated;
revoke all on function public.airport_control_offline(text, text)
  from public, anon, authenticated;
grant execute on function public.airport_control_online(text, text, text, text, double precision, double precision, text, text)
  to service_role;
grant execute on function public.airport_control_offline(text, text)
  to service_role;
