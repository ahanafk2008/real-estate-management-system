from pathlib import Path

p = Path(__file__).resolve().parent / "00085_import_staging.sql"
s = p.read_text(encoding="utf-8")

s = s.replace(
    "  v_run_id uuid;\n  v_count int;\nbegin",
    "  v_run_id uuid;\n  v_count int;\n  v_rec public.import_records;\n  v_error text;\nbegin",
)
start = s.index("  -- Per-record blocking validation")
end = s.index("  update public.import_runs set")
new_block = r"""  -- Per-record blocking validation (staging plan §7 rules 1-6, plus the
  -- unresolved-source gates expressed as HELD*/BLOCKED* flags).
  v_error_map := '{}'::jsonb;
  v_errors := 0;
  v_count := 0;
  for v_rec in
    select * from public.import_records
     where batch_id = p_batch_id
     order by import_ref
  loop
    v_count := v_count + 1;
    v_error := null;

    if exists (select 1 from unnest(v_rec.flags) f where f like 'HELD%' or f like 'BLOCKED%') then
      v_error := 'record is gated by an unresolved source decision';

    elsif v_rec.entity_type = 'PROJECT' then
      if btrim(coalesce(v_rec.payload ->> 'name', '')) = '' then
        v_error := 'project name is missing (decision a)';
      elsif exists (
        select 1 from public.projects p
        where lower(btrim(p.name)) = lower(btrim(v_rec.payload ->> 'name'))
          and p.deleted_at is null) then
        v_error := 'project name already exists; stop for review';
      end if;

    elsif v_rec.entity_type = 'PROPERTY' then
      if btrim(coalesce(v_rec.payload ->> 'plot_number', '')) = '' then
        v_error := 'plot number is missing';
      elsif coalesce(v_rec.payload ->> 'project_ref', '') = ''
            and coalesce(v_rec.payload ->> 'project_id', '') = '' then
        v_error := 'property has neither project_ref nor project_id';
      elsif coalesce(v_rec.payload ->> 'project_ref', '') <> ''
            and not exists (
              select 1 from public.import_records pr
              where pr.batch_id = v_rec.batch_id
                and pr.import_ref = v_rec.payload ->> 'project_ref'
                and pr.entity_type = 'PROJECT') then
        v_error := 'project_ref does not resolve to a staged PROJECT record';
      elsif exists (
        select 1 from public.properties p
        join public.import_records pr on pr.batch_id = v_rec.batch_id
          and pr.import_ref = v_rec.payload ->> 'project_ref'
          and pr.entity_type = 'PROJECT'
          and pr.created_entity_id = p.project_id
        where p.plot_number = btrim(v_rec.payload ->> 'plot_number')
          and p.deleted_at is null) then
        v_error := 'plot number duplicate within the target project';
      end if;

    elsif v_rec.entity_type = 'BMR_HEADER' then
      if btrim(coalesce(v_rec.payload ->> 'bmr_number', '')) = '' then
        v_error := 'BMR number is missing';
      elsif exists (
        select 1 from public.bmr_accounts b
        where b.owner_id = v_rec.owner_id
          and b.bmr_number_key = upper(regexp_replace(btrim(v_rec.payload ->> 'bmr_number'), '\s+', '', 'g'))) then
        v_error := 'BMR number duplicate key within owner scope';
      elsif coalesce(v_rec.payload ->> 'customer_ref', '') <> ''
            and not exists (
              select 1 from public.import_records cr
              where cr.batch_id = v_rec.batch_id
                and cr.import_ref = v_rec.payload ->> 'customer_ref'
                and cr.entity_type = 'CUSTOMER') then
        v_error := 'customer_ref does not resolve to a staged CUSTOMER record';
      elsif coalesce(v_rec.payload ->> 'project_ref', '') <> ''
            and not exists (
              select 1 from public.import_records pr
              where pr.batch_id = v_rec.batch_id
                and pr.import_ref = v_rec.payload ->> 'project_ref'
                and pr.entity_type = 'PROJECT') then
        v_error := 'project_ref does not resolve to a staged PROJECT record';
      end if;

    elsif v_rec.entity_type = 'CUSTOMER' then
      if btrim(coalesce(v_rec.payload ->> 'full_name', '')) = '' then
        v_error := 'customer full_name is missing';
      elsif exists (
        select 1 from public.customers c
        where c.deleted_at is null
          and lower(btrim(c.full_name)) = lower(btrim(v_rec.payload ->> 'full_name'))
          and coalesce(lower(btrim(c.father_name)), '') = coalesce(lower(btrim(v_rec.payload ->> 'father_name')), '')
          and coalesce(btrim(c.phone), '') = coalesce(btrim(v_rec.payload ->> 'phone'), '')) then
        v_error := 'customer identity conflict: the same name/father/phone already exists (confirm it is the same person)';
      end if;

    elsif v_rec.entity_type = 'BOOKING' then
      if coalesce(v_rec.payload ->> 'booking_date_iso', '') = '' then
        v_error := 'booking date missing/unparseable';
      elsif coalesce((v_rec.payload ->> 'booking_amount')::numeric, 0) <= 0 then
        v_error := 'booking amount must be positive';
      elsif coalesce(v_rec.payload ->> 'bmr_ref', '') = '' then
        v_error := 'booking has no bmr_ref';
      elsif coalesce(v_rec.payload ->> 'property_ref', '') = '' then
        v_error := 'booking has no property_ref';
      end if;
    end if;

    update public.import_records
       set status = case when v_error is null then 'VALIDATED' else 'ERROR' end,
           error = v_error
     where id = v_rec.id;

    if v_error is not null then
      v_errors := v_errors + 1;
      v_error_map := v_error_map || jsonb_build_object(v_rec.import_ref, v_error);
    end if;
  end loop;

"""
s = s[:start] + new_block + s[end:]
p.write_text(s, encoding="utf-8")
print("preview simplified")
