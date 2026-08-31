-- Modified seed for local development with actual auth user UUIDs
-- Admin UUID: 9490701d-541b-4f05-ac13-31e7a1d7f551
-- Staff UUID: 2c823fbd-4616-46b4-bbe9-a9c99ccd24b5

-- Safety gate
do $$
begin
  if coalesce(current_setting('app.environment', true), 'production') <> 'development' then
    raise exception 'seed blocked: app.environment is not ''development'' (current=%)', current_setting('app.environment', true);
  end if;
end $$;

do $$
declare
  v_admin uuid := '9490701d-541b-4f05-ac13-31e7a1d7f551';
  v_project uuid := '00000000-0000-0000-0000-000000000100';
  v_c1 uuid := '00000000-0000-0000-0000-000000000200';
  v_c2 uuid := '00000000-0000-0000-0000-000000000201';
  v_bmr1 uuid;
  v_bmr2 uuid;
  v_bp101 uuid;
  v_bp102 uuid;
  v_bp103 uuid;
  v_d1 uuid;
  v_d2 uuid;
  v_i1 uuid; v_i2 uuid; v_i3 uuid; v_i4 uuid;
  v_rc1 uuid; v_rc2 uuid; v_rc3 uuid; v_rc4 uuid; v_rc5 uuid;
begin
  -- Bind the session to the seeded admin profile
  perform set_config('request.jwt.claim.sub', v_admin::text, true);

  -- Fake staff profiles (auth users already created via Admin API)
  insert into public.profiles (id, full_name, role, phone, is_active)
  values
    (v_admin, 'Dev Admin', 'ADMIN', '01700000001', true),
    ('2c823fbd-4616-46b4-bbe9-a9c99ccd24b5', 'Dev Staff', 'STAFF', '01700000002', true)
  on conflict (id) do nothing;

  -- Fake project
  insert into public.projects (id, name, location, status, owner_id)
  values ('00000000-0000-0000-0000-000000000100', 'Fake Alpha Residential', 'Dhaka (fake)', 'ACTIVE', v_admin)
  on conflict (id) do nothing;

  -- Fake customers
  insert into public.customers (id, full_name, father_name, phone, email, nid, address, status, owner_id)
  values
    ('00000000-0000-0000-0000-000000000200', 'Asif Rahman (fake)', 'Kamal Rahman', '01710000001', 'asif.fake@example.test', '19901234567', 'Dhanmondi (fake)', 'ACTIVE', v_admin),
    ('00000000-0000-0000-0000-000000000201', 'Fatema Begum (fake)', 'Abdul Karim', '01820000001', 'fatema.fake@example.test', '19919876543', 'Mirpur (fake)', 'ACTIVE', v_admin),
    ('00000000-0000-0000-0000-000000000202', 'Rahim Uddin (fake)', 'Mofiz Uddin', '01930000001', 'rahim.fake@example.test', '19861234599', 'Uttara (fake)', 'ACTIVE', v_admin)
  on conflict (id) do nothing;

  -- Fake plots
  insert into public.properties (id, project_id, plot_number, size, size_unit, price, status, owner_id)
  values
    ('00000000-0000-0000-0000-000000000300', '00000000-0000-0000-0000-000000000100', '101', 5, 'katha', 500000, 'AVAILABLE', v_admin),
    ('00000000-0000-0000-0000-000000000301', '00000000-0000-0000-0000-000000000100', '102', 5, 'katha', 500000, 'AVAILABLE', v_admin),
    ('00000000-0000-0000-0000-000000000302', '00000000-0000-0000-0000-000000000100', '103', 4, 'katha', 420000, 'AVAILABLE', v_admin),
    ('00000000-0000-0000-0000-000000000303', '00000000-0000-0000-0000-000000000100', '104', 4, 'katha', 420000, 'AVAILABLE', v_admin)
  on conflict (id) do nothing;

  -- Fake BMRs + schedules + plot links + payments (only on a fresh database)
  if exists (select 1 from public.bmr_accounts) then
    raise notice 'seed: bmr_accounts already populated; skipping fake BMR creation';
    return;
  end if;

  -- BMR 100 (sequence), two plots, shared 50-installment schedule (REQ 1).
  v_bmr1 := public.create_bmr(v_c1, v_project, 2800.00, v_admin);
  v_bp101 := public.link_plot_to_bmr(v_bmr1, '00000000-0000-0000-0000-000000000300', current_date, 50000.00, v_admin);
  v_bp102 := public.link_plot_to_bmr(v_bmr1, '00000000-0000-0000-0000-000000000301', current_date, 50000.00, v_admin);

  -- fake development charges (REQ 3)
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr1, v_bp101, 'Road development (fake)', 20000.00, 0, 'ACTIVE')
  returning id into v_d1;
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr1, null, 'WASA line (fake)', 10000.00, 0, 'ACTIVE')
  returning id into v_d2;

  -- fake payment: one payment across two plots (REQ 9 shape)
  perform public.record_payment(
    v_bmr1, 40000.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp101, 'amount', 20000.00, 'bmr_property_id', v_bp101),
      jsonb_build_object('type', 'BOOKING', 'target_id', v_bp102, 'amount', 20000.00, 'bmr_property_id', v_bp102)
    ),
    v_admin, p_notes => 'fake multi-plot booking payment'
  );

  -- fake payment: installments 1..3
  select id into v_i1 from public.installments where bmr_id = v_bmr1 and installment_no = 1;
  select id into v_i2 from public.installments where bmr_id = v_bmr1 and installment_no = 2;
  select id into v_i3 from public.installments where bmr_id = v_bmr1 and installment_no = 3;
  perform public.record_payment(
    v_bmr1, 8400.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i1, 'amount', 2800.00, 'bmr_property_id', null),
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i2, 'amount', 2800.00, 'bmr_property_id', null),
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i3, 'amount', 2800.00, 'bmr_property_id', null)
    ),
    v_admin, p_notes => 'fake installments 1-3'
  );

  -- fake cheque payment: installment 4
  select id into v_i4 from public.installments where bmr_id = v_bmr1 and installment_no = 4;
  perform public.record_payment(
    v_bmr1, 2800.00, current_date, 'CHEQUE',
    jsonb_build_array(
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i4, 'amount', 2800.00, 'bmr_property_id', null)
    ),
    v_admin, p_cheque_number => 'CHQ-0001', p_bank_name => 'Fake Bank', p_notes => 'fake cheque'
  );

  -- BMR 101 (sequence), one plot
  v_bmr2 := public.create_bmr(v_c2, v_project, 2800.00, v_admin);
  v_bp103 := public.link_plot_to_bmr(v_bmr2, '00000000-0000-0000-0000-000000000302', current_date, 50000.00, v_admin);

  -- Fake registration charges
  -- 1) UNPAID — registration fee, no money received.
  v_rc1 := public.create_registration_charge(
    v_bmr2, 'REGISTRATION_FEE', 'Sub-registration office fee (fake)', 15000.00,
    current_date + 30, v_admin);

  -- 2) PARTIALLY PAID — stamp duty 20000, 15000 received, 5000 outstanding.
  v_rc2 := public.create_registration_charge(
    v_bmr2, 'STAMP_DUTY', 'Stamp duty (fake)', 20000.00,
    current_date + 45, v_admin);
  perform public.record_payment(
    v_bmr2, 15000.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc2, 'amount', 15000.00, 'bmr_property_id', null)
    ),
    v_admin, p_notes => 'fake partial stamp-duty payment'
  );

  -- 3) FULLY PAID — mutation/namjari 5000 settled in full.
  v_rc3 := public.create_registration_charge(
    v_bmr2, 'MUTATION_NAMJARI', 'Mutation / namjari fee (fake)', 5000.00,
    current_date - 10, v_admin);
  perform public.record_payment(
    v_bmr2, 5000.00, current_date, 'MOBILE_BANKING',
    jsonb_build_array(
      jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc3, 'amount', 5000.00, 'bmr_property_id', null)
    ),
    v_admin, p_mobile_banking_provider => 'BKASH', p_transaction_reference => 'TRX-FAKE-0001',
    p_notes => 'fake mutation fee payment'
  );

  -- 4) EDITED AFTER PAYMENT — raised 20000 -> 22000 while 15000 was already
  --    allocated. The original payment allocation must remain untouched; the
  --    outstanding is re-derived by the ledger (7000). The edit requires a
  --    reason, which lands in audit_logs.
  v_rc4 := public.create_registration_charge(
    v_bmr2, 'LOCAL_GOVERNMENT_TAX', 'City corporation tax (fake)', 20000.00,
    current_date + 60, v_admin);
  perform public.record_payment(
    v_bmr2, 15000.00, current_date, 'CHEQUE',
    jsonb_build_array(
      jsonb_build_object('type', 'REG_CHARGE', 'target_id', v_rc4, 'amount', 15000.00, 'bmr_property_id', null)
    ),
    v_admin, p_cheque_number => 'CHQ-0002', p_bank_name => 'Fake Bank',
    p_notes => 'fake partial tax payment'
  );
  perform public.edit_registration_charge(
    v_rc4, 'LOCAL_GOVERNMENT_TAX', 'City corporation tax (fake, revised)', 22000.00,
    current_date + 60, 'Revised after final assessment (fake)', v_admin);

  -- 5) VOIDED — unpaid charge cancelled; it stays in history/audit.
  v_rc5 := public.create_registration_charge(
    v_bmr2, 'DOCUMENT_DEED', 'Certified deed copy (fake)', 3000.00,
    current_date + 15, v_admin);
  perform public.void_registration_charge(v_rc5, 'Duplicate entry (fake)', v_admin);
end $$;