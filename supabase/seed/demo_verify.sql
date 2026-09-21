-- =============================================================================
-- demo_verify.sql — financial consistency audit for the DEMO dataset.
-- Read-only: every check must return 0 rows (the later sections report state).
-- Scope: ALL data (so it also catches cross-contamination with the base
-- 'Fake Alpha' dev seed), with DEMO-only sections keyed on the 'DEMO' markers.
-- Run with:
--   Get-Content supabase/seed/demo_verify.sql -Raw | docker exec -i `
--     supabase_db_real-estate-management-system psql -U postgres -d postgres
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. CACHE CONSISTENCY — paid_amount / booking_money_received caches must
--    equal the ACTIVE-allocation ledger (the single source of truth).
--    EXPECTED: 0 rows.
-- ---------------------------------------------------------------------------
select 'installment_cache_mismatch' as check, i.id
  from public.installments i
 where i.paid_amount <> coalesce((select sum(a.amount) from public.payment_allocations a
                                   where a.installment_id = i.id and a.status = 'ACTIVE'), 0)
union all
select 'dev_charge_cache_mismatch', d.id
  from public.development_charges d
 where d.paid_amount <> coalesce((select sum(a.amount) from public.payment_allocations a
                                  where a.development_charge_id = d.id and a.status = 'ACTIVE'), 0)
union all
select 'reg_charge_cache_mismatch', r.id
  from public.registration_charges r
 where r.paid_amount <> coalesce((select sum(a.amount) from public.payment_allocations a
                                  where a.registration_charge_id = r.id and a.status = 'ACTIVE'), 0)
union all
select 'booking_cache_mismatch', bp.id
  from public.bmr_properties bp
 where bp.booking_money_received <> coalesce((select sum(a.amount) from public.payment_allocations a
                                              where a.bmr_property_id = bp.id
                                                and a.allocation_type = 'BOOKING'
                                                and a.status = 'ACTIVE'), 0);

-- ---------------------------------------------------------------------------
-- 2. PAYMENT <-> ALLOCATION BALANCE — every payment's allocations (ACTIVE +
--    REVERSED) must total exactly the payment amount; allocations must belong
--    to the payment's BMR. EXPECTED: 0 rows.
-- ---------------------------------------------------------------------------
select 'payment_alloc_total_mismatch' as check, p.id
  from public.payments p
 where p.amount <> coalesce((select sum(a.amount) from public.payment_allocations a
                             where a.payment_id = p.id), 0)
union all
select 'allocation_payment_bmr_mismatch', a.id
  from public.payment_allocations a
  join public.payments p on p.id = a.payment_id
 where a.bmr_id <> p.bmr_id
union all
select 'active_payment_without_allocations', p.id
  from public.payments p
 where p.status = 'ACTIVE'
   and not exists (select 1 from public.payment_allocations a where a.payment_id = p.id);

-- ---------------------------------------------------------------------------
-- 3. REFUND CONSISTENCY — refund lines must total the refund, reference the
--    refund's payment, never exceed the source allocation, and only exist on
--    ACTIVE payments/BMRs. EXPECTED: 0 rows.
-- ---------------------------------------------------------------------------
select 'refund_alloc_total_mismatch' as check, r.id
  from public.refunds r
 where r.amount <> coalesce((select sum(ra.amount) from public.refund_allocations ra
                             where ra.refund_id = r.id), 0)
union all
select 'refund_alloc_payment_mismatch', ra.id
  from public.refund_allocations ra
  join public.refunds r on r.id = ra.refund_id
  join public.payment_allocations a on a.id = ra.payment_allocation_id
 where a.payment_id <> r.payment_id
union all
select 'refund_alloc_exceeds_allocation', ra.id
  from public.refund_allocations ra
  join public.payment_allocations a on a.id = ra.payment_allocation_id
 where ra.amount > a.amount
union all
select 'refund_on_nonactive_payment', r.id
  from public.refunds r
  join public.payments p on p.id = r.payment_id
 where p.status <> 'ACTIVE'
union all
select 'refund_on_nonactive_bmr', r.id
  from public.refunds r
  join public.bmr_accounts b on b.id = r.bmr_id
 where b.status <> 'ACTIVE'
union all
select 'reversed_allocation_without_pointer', a.id
  from public.payment_allocations a
 where a.status = 'REVERSED'
   and a.reversed_by_allocation_id is null
   and a.reversed_by_refund_allocation_id is null;

-- ---------------------------------------------------------------------------
-- 4. LEDGER SANITY — no negative outstanding, no over-allocation anywhere.
--    EXPECTED: 0 rows.
-- ---------------------------------------------------------------------------
select 'negative_ledger_remaining' as check, bmr_id
  from public.v_bmr_ledger
 where total_payable - total_paid < 0
union all
select 'overpaid_booking', bp.id
  from public.bmr_properties bp
 where bp.booking_money_received > bp.booking_money_amount
union all
select 'overpaid_dev_charge', d.id
  from public.development_charges d
 where d.paid_amount > d.amount_due
union all
select 'overpaid_reg_charge', r.id
  from public.registration_charges r
 where r.paid_amount > r.amount;

-- ---------------------------------------------------------------------------
-- 5. INSTALLMENT RULES — wholly paid or wholly unpaid only. EXPECTED: 0 rows.
-- ---------------------------------------------------------------------------
select 'partial_paid_installment' as check, id
  from public.installments
 where paid_amount <> 0 and paid_amount <> amount;

-- ---------------------------------------------------------------------------
-- 6. OWNERSHIP — exactly one open period per BMR; the open period's customer
--    must match the BMR's cached customer_id. EXPECTED: 0 rows.
-- ---------------------------------------------------------------------------
select 'missing_current_owner' as check, b.id
  from public.bmr_accounts b
 where not exists (select 1 from public.ownership_history o
                    where o.bmr_id = b.id and o.valid_to is null)
union all
select 'multiple_current_owner', bmr_id
  from public.ownership_history
 where valid_to is null
 group by bmr_id
having count(*) > 1
union all
select 'owner_cache_mismatch', b.id
  from public.bmr_accounts b
  join public.ownership_history o on o.bmr_id = b.id and o.valid_to is null
 where b.customer_id <> o.owner_customer_id;

-- ---------------------------------------------------------------------------
-- 7. PROPERTY / LINK STATE — a plot with an ACTIVE link must be BOOKED (or
--    SOLD only while a settlement cancellation marker names its BMR);
--    AVAILABLE plots must have no link rows at all. EXPECTED: 0 rows.
-- ---------------------------------------------------------------------------
select 'active_link_plot_not_booked' as check, p.id
  from public.properties p
  join public.bmr_properties bp on bp.property_id = p.id and bp.status = 'ACTIVE'
 where p.status not in ('BOOKED', 'SOLD')
   and not exists (select 1 from public.settlement_cancellation_marker m where m.bmr_id = bp.bmr_id)
union all
select 'sold_plot_without_completed_bmr', p.id
  from public.properties p
  join public.bmr_properties bp on bp.property_id = p.id
  join public.bmr_accounts b on b.id = bp.bmr_id
 where p.status = 'SOLD' and b.status <> 'COMPLETED'
union all
select 'available_plot_with_any_link', p.id
  from public.properties p
 where p.status = 'AVAILABLE'
   and exists (select 1 from public.bmr_properties bp where bp.property_id = p.id)
union all
select 'link_property_project_mismatch', bp.id
  from public.bmr_properties bp
  join public.bmr_accounts b on b.id = bp.bmr_id
  join public.properties p on p.id = bp.property_id
 where p.project_id <> b.project_id;

-- ---------------------------------------------------------------------------
-- 8. ORPHAN CHECK — every child row must resolve to its parent. EXPECTED: 0.
-- ---------------------------------------------------------------------------
select 'orphan_allocation_installment' as check, a.id
  from public.payment_allocations a
  left join public.installments i on i.id = a.installment_id
 where a.allocation_type = 'INSTALLMENT' and i.id is null
union all
select 'orphan_allocation_dev_charge', a.id
  from public.payment_allocations a
  left join public.development_charges d on d.id = a.development_charge_id
 where a.allocation_type = 'DEV_CHARGE' and d.id is null
union all
select 'orphan_allocation_reg_charge', a.id
  from public.payment_allocations a
  left join public.registration_charges r on r.id = a.registration_charge_id
 where a.allocation_type = 'REG_CHARGE' and r.id is null
union all
select 'orphan_refund_alloc', ra.id
  from public.refund_allocations ra
  left join public.payment_allocations a on a.id = ra.payment_allocation_id
 where a.id is null
union all
select 'orphan_trash_record', dr.id
  from public.deleted_records dr
  left join public.customers c on dr.entity_type = 'customers' and c.id = dr.entity_id
  left join public.properties p2 on dr.entity_type = 'properties' and p2.id = dr.entity_id
 where c.id is null and p2.id is null;

-- ---------------------------------------------------------------------------
-- 9. COMPANY COHERENCE (Batch 12) — the demo dataset must live in exactly one
--    usable deployment company ('Main Company'), with the two seeded dev
--    accounts as its ADMIN/STAFF members. Organizations are resolved BY NAME,
--    never by hard-coded uuid, so the checks track the real deployment company
--    dynamically. A duplicated 'Main Company' is itself a violation: it must
--    never be silently treated as success here. EXPECTED: 0 rows.
-- ---------------------------------------------------------------------------
select 'duplicate_main_company' as check, o.id
  from public.organizations o
 where o.name = 'Main Company'
   and (select count(*) from public.organizations where name = 'Main Company') > 1
union all
select 'missing_main_company', null::uuid
 where not exists (select 1 from public.organizations where name = 'Main Company')
union all
select 'main_company_inactive', o.id
  from public.organizations o
 where o.name = 'Main Company'
   and not o.is_active
union all
select 'dev_admin_not_in_main_company', p.id
  from public.profiles p
 where p.id = '00000000-0000-0000-0000-000000000001'
   and p.company_id is distinct from
       (select id from public.organizations where name = 'Main Company' order by id limit 1)
union all
select 'dev_staff_not_in_main_company', p.id
  from public.profiles p
 where p.id = '00000000-0000-0000-0000-000000000002'
   and p.company_id is distinct from
       (select id from public.organizations where name = 'Main Company' order by id limit 1)
union all
select 'dev_admin_role_not_admin', p.id
  from public.profiles p
 where p.id = '00000000-0000-0000-0000-000000000001'
   and p.role <> 'ADMIN'
union all
select 'dev_staff_role_not_staff', p.id
  from public.profiles p
 where p.id = '00000000-0000-0000-0000-000000000002'
   and p.role <> 'STAFF'
union all
select 'demo_project_not_in_main_company', pr.id
  from public.projects pr
 where pr.name like 'DEMO %'
   and pr.company_id is distinct from
       (select id from public.organizations where name = 'Main Company' order by id limit 1)
union all
select 'demo_customer_not_in_main_company', c.id
  from public.customers c
 where c.nid like 'DEMO-%'
   and c.company_id is distinct from
       (select id from public.organizations where name = 'Main Company' order by id limit 1)
union all
select 'demo_property_not_in_main_company', pp.id
  from public.properties pp
 where pp.project_id in (select id from public.projects where name like 'DEMO %')
   and pp.company_id is distinct from
       (select id from public.organizations where name = 'Main Company' order by id limit 1)
union all
select 'demo_bmr_not_in_main_company', b.id
  from public.bmr_accounts b
 where b.project_id in (select id from public.projects where name like 'DEMO %')
   and b.company_id is distinct from
       (select id from public.organizations where name = 'Main Company' order by id limit 1)
union all
select 'demo_deed_not_in_main_company', l.id
  from public.land_registrations l
 where l.deed_number like 'DEMO-DEED-%'
   and l.company_id is distinct from
       (select id from public.organizations where name = 'Main Company' order by id limit 1)
union all
select 'demo_project_company_less', pr.id
  from public.projects pr
 where pr.name like 'DEMO %' and pr.company_id is null
union all
select 'demo_customer_company_less', c.id
  from public.customers c
 where c.nid like 'DEMO-%' and c.company_id is null
union all
select 'demo_property_company_less', pp.id
  from public.properties pp
 where pp.project_id in (select id from public.projects where name like 'DEMO %')
   and pp.company_id is null
union all
select 'demo_bmr_company_less', b.id
  from public.bmr_accounts b
 where b.project_id in (select id from public.projects where name like 'DEMO %')
   and b.company_id is null
union all
select 'demo_deed_company_less', l.id
  from public.land_registrations l
 where l.deed_number like 'DEMO-DEED-%' and l.company_id is null
union all
select 'demo_project_in_signup_workspace', pr.id
  from public.projects pr
 where pr.name like 'DEMO %'
   and pr.company_id in (select id from public.organizations where name like '%''s Workspace')
union all
select 'demo_customer_in_signup_workspace', c.id
  from public.customers c
 where c.nid like 'DEMO-%'
   and c.company_id in (select id from public.organizations where name like '%''s Workspace')
union all
select 'demo_property_in_signup_workspace', pp.id
  from public.properties pp
 where pp.project_id in (select id from public.projects where name like 'DEMO %')
   and pp.company_id in (select id from public.organizations where name like '%''s Workspace')
union all
select 'demo_bmr_in_signup_workspace', b.id
  from public.bmr_accounts b
 where b.project_id in (select id from public.projects where name like 'DEMO %')
   and b.company_id in (select id from public.organizations where name like '%''s Workspace')
union all
select 'demo_deed_in_signup_workspace', l.id
  from public.land_registrations l
 where l.deed_number like 'DEMO-DEED-%'
   and l.company_id in (select id from public.organizations where name like '%''s Workspace');

-- ---------------------------------------------------------------------------
-- 10. DEMO STATE REPORT (informational) — one row per DEMO BMR with ledger
--    values and installment/payment counts.
-- ---------------------------------------------------------------------------
select b.bmr_number, b.status as bmr_status, c.full_name, pr.name as project,
       v.total_payable, v.total_paid, v.total_payable - v.total_paid as outstanding,
       (select count(*) from public.installments i
         where i.bmr_id = b.id and i.status = 'ACTIVE' and i.paid_amount = i.amount) as inst_paid,
       (select count(*) from public.installments i
         where i.bmr_id = b.id and i.status = 'ACTIVE' and i.paid_amount = 0) as inst_unpaid,
       (select count(*) from public.installments i
         where i.bmr_id = b.id and i.status = 'CANCELLED') as inst_cancelled,
       (select count(*) from public.payments p where p.bmr_id = b.id) as payments,
       (select count(*) from public.refunds r where r.bmr_id = b.id) as refunds
  from public.bmr_accounts b
  join public.customers c on c.id = b.customer_id
  join public.projects pr on pr.id = b.project_id
  join public.v_bmr_ledger v on v.bmr_id = b.id
 where pr.name like 'DEMO %'
 order by b.bmr_number;

-- ---------------------------------------------------------------------------
-- 11. DEMO STATE REPORT (informational) — payment/charge states + audit count.
-- ---------------------------------------------------------------------------
select 'payments_by_status' as metric, coalesce(status::text, 'TOTAL') as detail, count(*)::text as value
  from public.payments where bmr_id in (select id from public.bmr_accounts b
    where b.project_id in (select id from public.projects where name like 'DEMO %'))
 group by status
union all
select 'dev_charges_by_status', status, count(*)::text from public.development_charges
 where bmr_id in (select id from public.bmr_accounts b
   where b.project_id in (select id from public.projects where name like 'DEMO %'))
 group by status
union all
select 'reg_charges_by_status', status, count(*)::text from public.registration_charges
 where bmr_id in (select id from public.bmr_accounts b
   where b.project_id in (select id from public.projects where name like 'DEMO %'))
 group by status
union all
select 'audit_log_entries_for_demo', 'actions', count(*)::text from public.audit_logs
 where summary like '%DEMO%'
 order by 1, 2;
