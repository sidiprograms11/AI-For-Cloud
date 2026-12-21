-- Kora : contexte issu de la configuration active de la console et quotas d'appels IA.
-- Fonctions réservées au rôle serveur (Edge Function kora-chat) ; aucun accès navigateur.

create function public.kora_context(p_question text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_release public.workspace_releases%rowtype;
  v_query tsquery;
  v_sources jsonb;
begin
  if p_question is null or length(trim(p_question)) not between 1 and 2000 then
    raise sqlstate 'PT422' using message = 'Question attendue : 1 à 2 000 caractères.';
  end if;
  select r.* into v_release
    from public.workspace_active_configuration a
    join public.workspace_releases r on r.id = a.release_id
    where a.singleton;
  if not found then
    return jsonb_build_object('release_id', null, 'release_version', null,
      'instructions', null, 'sources', '[]'::jsonb);
  end if;
  v_query := websearch_to_tsquery('french'::regconfig, p_question);
  select coalesce(jsonb_agg(doc), '[]'::jsonb) into v_sources from (
    select jsonb_build_object('id', s->>'id', 'title', s->>'title', 'provider', s->>'provider',
      'url', s->>'url', 'revision', s->'revision',
      'excerpt', left(ts_headline('french'::regconfig, s->>'content', v_query,
        'StartSel="", StopSel="", MaxWords=110, MinWords=25'), 2000)) doc
    from jsonb_array_elements(v_release.snapshot->'sources') s
    where to_tsvector('french'::regconfig, coalesce(s->>'title', '') || ' ' || coalesce(s->>'content', '')) @@ v_query
    order by ts_rank(to_tsvector('french'::regconfig, coalesce(s->>'title', '') || ' ' || coalesce(s->>'content', '')), v_query) desc
    limit 3
  ) matches;
  return jsonb_build_object(
    'release_id', v_release.id,
    'release_version', v_release.version,
    'instructions', left(coalesce(v_release.snapshot->'prompt'->>'content', ''), 6000),
    'sources', v_sources);
end;
$$;

create function public.kora_reserve_request(
  p_owner uuid, p_provider text, p_model text,
  p_per_minute integer, p_per_day integer, p_global_per_day integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_request uuid := gen_random_uuid();
  v_day timestamptz := date_trunc('day', now() at time zone 'utc') at time zone 'utc';
begin
  if p_owner is null then
    raise sqlstate 'PT401' using message = 'Connexion requise.';
  end if;
  -- Verrou de transaction : deux requêtes simultanées ne peuvent pas dépasser les quotas.
  perform pg_advisory_xact_lock(hashtext('kora_chat_quota'));
  if (select count(*) from public.ai_requests
      where operation = 'kora_chat' and owner_id = p_owner
        and created_at > now() - interval '1 minute') >= p_per_minute then
    raise sqlstate 'PT429' using message = 'Trop de messages en peu de temps. Patientez une minute.';
  end if;
  if (select count(*) from public.ai_requests
      where operation = 'kora_chat' and owner_id = p_owner and created_at >= v_day) >= p_per_day then
    raise sqlstate 'PT429' using message = format(
      'Vous avez atteint la limite de %s messages par jour. Revenez demain.', p_per_day);
  end if;
  if (select count(*) from public.ai_requests
      where operation = 'kora_chat' and created_at >= v_day) >= p_global_per_day then
    raise sqlstate 'PT503' using message = 'Kora a atteint sa limite d’utilisation pour aujourd’hui. Revenez demain.';
  end if;
  insert into public.ai_requests(request_id, owner_id, operation, provider, model, prompt_version, status)
    values (v_request, p_owner, 'kora_chat', left(p_provider, 40), left(p_model, 80), 'kora-chat-v1', 'reserved');
  return v_request;
end;
$$;

create function public.kora_finish_request(
  p_request_id uuid, p_status text, p_input_tokens integer default null, p_output_tokens integer default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('completed', 'failed') then
    raise sqlstate 'PT422' using message = 'Statut inconnu.';
  end if;
  update public.ai_requests
    set status = p_status,
        input_tokens = case when p_input_tokens >= 0 then p_input_tokens end,
        output_tokens = case when p_output_tokens >= 0 then p_output_tokens end
    where request_id = p_request_id and operation = 'kora_chat' and status = 'reserved';
end;
$$;

revoke all on function public.kora_context(text) from public, anon, authenticated;
revoke all on function public.kora_reserve_request(uuid, text, text, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.kora_finish_request(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.kora_context(text) to service_role;
grant execute on function public.kora_reserve_request(uuid, text, text, integer, integer, integer) to service_role;
grant execute on function public.kora_finish_request(uuid, text, integer, integer) to service_role;
