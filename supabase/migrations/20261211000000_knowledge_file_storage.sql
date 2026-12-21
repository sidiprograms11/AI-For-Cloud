-- Originaux privés et liens immuables par révision. Aucun accès client direct.
create table public.workspace_files (
  id uuid primary key default gen_random_uuid(),
  bucket text not null default 'knowledge-sources' check(bucket = 'knowledge-sources'),
  path text not null unique,
  filename text not null check(length(filename) between 1 and 200),
  mime_type text not null check(mime_type in ('text/plain', 'text/markdown', 'application/pdf')),
  byte_size integer not null check(byte_size between 1 and 5242880),
  sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'pending' check(state in ('pending', 'stored', 'missing', 'corrupted')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  verified_at timestamptz
);
create table public.workspace_item_files (
  item_id uuid not null,
  revision integer not null,
  file_id uuid not null references public.workspace_files(id),
  content_sha256 text not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  primary key(item_id, revision),
  foreign key(item_id, revision) references public.workspace_item_history(item_id, revision)
);
create index workspace_item_files_file_idx on public.workspace_item_files(file_id);
alter table public.workspace_files enable row level security;
alter table public.workspace_item_files enable row level security;
revoke all on public.workspace_files, public.workspace_item_files from public, anon, authenticated;
grant all on public.workspace_files, public.workspace_item_files to service_role;

create function public.knowledge_api(p_action text, p_id uuid default null, p_payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_file public.workspace_files%rowtype;
  v_item public.workspace_items%rowtype;
  v_id uuid;
  v_result jsonb;
  v_metadata jsonb;
  v_hash text;
  v_history_ok boolean;
  v_extension text;
begin
  if jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text) > 250000 then
    raise sqlstate 'PT422' using message = 'Données invalides.';
  end if;
  if p_action = 'record_check' then
    if auth.role() is distinct from 'service_role' then
      raise sqlstate 'PT403' using message = 'Vérification réservée au serveur.';
    end if;
    select * into v_file from public.workspace_files where id = p_id for update;
    if not found then raise sqlstate 'PT404' using message = 'Original introuvable.'; end if;
    update public.workspace_files set state = case
      when p_payload->>'missing' = 'true' then 'missing'
      when p_payload->>'sha256' = v_file.sha256 and p_payload->>'byte_size' = v_file.byte_size::text then 'stored'
      else 'corrupted' end, verified_at = clock_timestamp()
      where id = p_id returning * into v_file;
    return to_jsonb(v_file);
  end if;
  if v_actor is null then raise sqlstate 'PT401' using message = 'Connexion requise.'; end if;
  if not exists(select 1 from public.internal_members where user_id = v_actor) then
    raise sqlstate 'PT403' using message = 'Accès interne refusé.';
  end if;
  if p_action = 'reserve_file' then
    if jsonb_typeof(p_payload->'filename') is distinct from 'string'
      or length(p_payload->>'filename') not between 1 and 200
      or p_payload->>'filename' ~ '[[:cntrl:]/\\]'
      or coalesce(p_payload->>'sha256', '') !~ '^[0-9a-f]{64}$'
      or coalesce(p_payload->>'byte_size', '') !~ '^[0-9]{1,7}$' then
      raise sqlstate 'PT422' using message = 'Informations du fichier invalides.';
    end if;
    v_extension := lower(substring(p_payload->>'filename' from '\.([^.]+)$'));
    if v_extension is null or v_extension not in ('txt', 'md', 'pdf')
      or (p_payload->>'byte_size')::integer not between 1 and
        (case when v_extension = 'pdf' then 5242880 else 102400 end) then
      raise sqlstate 'PT422' using message = 'Format ou taille du fichier non autorisé.';
    end if;
    perform pg_advisory_xact_lock(982733);
    if (select count(*) from public.workspace_files) >= 1000 or
      (select count(*) from public.workspace_files f where created_by = v_actor
        and not exists(select 1 from public.workspace_item_files l where l.file_id = f.id)) >= 25 then
      raise sqlstate 'PT429' using message = 'Limite de fichiers atteinte ; vérifier les imports en attente.';
    end if;
    v_id := gen_random_uuid();
    insert into public.workspace_files(id, path, filename, mime_type, byte_size, sha256, created_by)
      values(v_id, 'workspace/' || v_id::text || '/original.' || v_extension,
        p_payload->>'filename', case v_extension when 'pdf' then 'application/pdf'
          when 'md' then 'text/markdown' else 'text/plain' end,
        (p_payload->>'byte_size')::integer, p_payload->>'sha256', v_actor)
      returning * into v_file;
    return to_jsonb(v_file);
  elsif p_action = 'get_file' then
    select * into v_file from public.workspace_files where id = p_id;
    if not found then raise sqlstate 'PT404' using message = 'Original introuvable.'; end if;
    if v_file.created_by <> v_actor and not exists(select 1 from public.workspace_item_files where file_id = p_id) then
      raise sqlstate 'PT403' using message = 'Original non rattaché réservé à son auteur.';
    end if;
    return to_jsonb(v_file);
  elsif p_action = 'save_item' then
    if p_payload->>'kind' = 'source' then
      if coalesce(p_payload->>'file_id', '') <> '' then
        begin v_id := (p_payload->>'file_id')::uuid;
        exception when invalid_text_representation then raise sqlstate 'PT422' using message = 'Original invalide.'; end;
        select * into v_file from public.workspace_files where id = v_id for update;
        if not found or v_file.state <> 'stored' then
          raise sqlstate 'PT409' using message = 'Le fichier doit être stocké et vérifié avant rattachement.';
        end if;
        if exists(select 1 from public.workspace_item_files where file_id = v_id and item_id is distinct from p_id)
          or (v_file.created_by <> v_actor and not exists(
            select 1 from public.workspace_item_files where file_id = v_id and item_id = p_id)) then
          raise sqlstate 'PT403' using message = 'Cet original ne peut pas être rattaché à cette fiche.';
        end if;
      elsif p_id is not null then
        select f.* into v_file from public.workspace_item_files l join public.workspace_files f on f.id = l.file_id
          where l.item_id = p_id order by l.revision desc limit 1 for share of f;
      end if;
      v_metadata := coalesce(p_payload->'metadata', '{}'::jsonb) - 'original_file_id' - 'original_sha256';
      if v_file.id is not null then
        v_metadata := v_metadata || jsonb_build_object('original_file_id', v_file.id::text,
          'original_sha256', v_file.sha256, 'imported_filename', v_file.filename);
      end if;
      p_payload := jsonb_set(p_payload, '{metadata}', v_metadata);
    end if;
    v_result := public.workspace_api('save_item', p_id, p_payload);
    if v_file.id is not null then
      insert into public.workspace_item_files(item_id, revision, file_id, content_sha256, created_by)
        values((v_result->>'id')::uuid, (v_result->>'revision')::integer, v_file.id,
          encode(extensions.digest(convert_to(v_result->>'content', 'UTF8'), 'sha256'), 'hex'), v_actor);
    end if;
    return public.knowledge_api('get_item', (v_result->>'id')::uuid);
  elsif p_action in ('get_item', 'inspect_item') then
    v_result := public.workspace_api('get_item', p_id);
    select * into v_item from public.workspace_items where id = p_id;
    v_hash := encode(extensions.digest(convert_to(v_item.content, 'UTF8'), 'sha256'), 'hex');
    select f.* into v_file from public.workspace_item_files l join public.workspace_files f on f.id = l.file_id
      where l.item_id = p_id and l.revision = v_item.revision;
    select h.snapshot->>'title' = v_item.title and h.snapshot->>'content' = v_item.content
      and h.snapshot->>'provider' = v_item.provider and h.snapshot->>'url' = v_item.url
      and h.snapshot->'metadata' = v_item.metadata into v_history_ok
      from public.workspace_item_history h where h.item_id = p_id and h.revision = v_item.revision;
    return v_result || jsonb_build_object('attachment', case when v_file.id is null then null else to_jsonb(v_file) end,
      'content_sha256', v_hash, 'history_matches', coalesce(v_history_ok, false));
  elsif p_action = 'overview' then
    v_result := public.workspace_api('overview');
    return v_result || jsonb_build_object('items', coalesce((select jsonb_agg(entry || jsonb_build_object(
      'attachment', (select to_jsonb(f) from public.workspace_item_files l join public.workspace_files f on f.id = l.file_id
        where l.item_id = (entry->>'id')::uuid and l.revision = (entry->>'revision')::integer)))
      from jsonb_array_elements(v_result->'items') entry), '[]'::jsonb));
  end if;
  raise sqlstate 'PT404' using message = 'Opération fichier introuvable.';
end;
$$;
revoke all on function public.knowledge_api(text, uuid, jsonb) from public, anon;
grant execute on function public.knowledge_api(text, uuid, jsonb) to authenticated, service_role;

-- Vue d'audit réservée aux administrateurs de la base, sans contenu privé en clair.
create view public.knowledge_storage_audit with (security_invoker = true) as
select i.id, i.title, i.revision, i.status, length(i.content) as text_characters,
  encode(extensions.digest(convert_to(i.content, 'UTF8'), 'sha256'), 'hex') as text_sha256,
  f.id as file_id, f.filename, f.bucket, f.path, f.byte_size, f.sha256 as file_sha256,
  f.state as file_state, f.verified_at,
  case when f.id is not null then 'original_lie'
    when i.metadata ? 'imported_filename' then 'ancien_import_original_absent'
    else 'texte_saisi_sans_original' end as storage_mode,
  exists(select 1 from storage.objects o where o.bucket_id = f.bucket and o.name = f.path) as object_present
from public.workspace_items i
left join public.workspace_item_files l on l.item_id = i.id and l.revision = i.revision
left join public.workspace_files f on f.id = l.file_id
where i.kind = 'source';
revoke all on public.knowledge_storage_audit from public, anon, authenticated;
grant select on public.knowledge_storage_audit to service_role;
