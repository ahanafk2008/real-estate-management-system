-- ==== v_bmr_ledger ====
 SELECT b.id AS bmr_id,
    b.bmr_number,
    b.project_id,
    b.customer_id,
    b.status AS bmr_status,
    b.installment_count,
    b.installment_amount,
    COALESCE(( SELECT sum(bp.booking_money_amount) AS sum
           FROM bmr_properties bp
          WHERE bp.bmr_id = b.id AND bp.status <> 'CANCELLED'::bmr_property_status), 0::numeric) + adj.booking_payable AS booking_money_payable,
    COALESCE(( SELECT sum(dc.amount_due) AS sum
           FROM development_charges dc
          WHERE dc.bmr_id = b.id AND dc.status <> 'CANCELLED'::text), 0::numeric) + adj.dev_payable AS dev_charges_payable,
    COALESCE(( SELECT sum(
                CASE
                    WHEN rc.charge_type = 'ADJUSTMENT_DISCOUNT'::text THEN - rc.amount
                    ELSE rc.amount
                END) AS sum
           FROM registration_charges rc
          WHERE rc.bmr_id = b.id AND rc.status <> 'CANCELLED'::text), 0::numeric) + adj.reg_payable AS reg_charges_payable,
    COALESCE(( SELECT sum(i.amount) AS sum
           FROM installments i
          WHERE i.bmr_id = b.id AND i.status <> 'CANCELLED'::installment_status), 0::numeric) + adj.installments_payable AS installments_payable,
    COALESCE(( SELECT sum(bp.booking_money_amount) AS sum
           FROM bmr_properties bp
          WHERE bp.bmr_id = b.id AND bp.status <> 'CANCELLED'::bmr_property_status), 0::numeric) + adj.booking_payable + COALESCE(( SELECT sum(dc.amount_due) AS sum
           FROM development_charges dc
          WHERE dc.bmr_id = b.id AND dc.status <> 'CANCELLED'::text), 0::numeric) + adj.dev_payable + COALESCE(( SELECT sum(
                CASE
                    WHEN rc.charge_type = 'ADJUSTMENT_DISCOUNT'::text THEN - rc.amount
                    ELSE rc.amount
                END) AS sum
           FROM registration_charges rc
          WHERE rc.bmr_id = b.id AND rc.status <> 'CANCELLED'::text), 0::numeric) + adj.reg_payable + COALESCE(( SELECT sum(i.amount) AS sum
           FROM installments i
          WHERE i.bmr_id = b.id AND i.status <> 'CANCELLED'::installment_status), 0::numeric) + adj.installments_payable + adj.total_payable AS total_payable,
    COALESCE(( SELECT sum(pa.amount) AS sum
           FROM payment_allocations pa
          WHERE pa.bmr_id = b.id AND pa.status = 'ACTIVE'::allocation_status), 0::numeric) + adj.booking_paid + adj.installments_paid + adj.dev_paid + adj.reg_paid + adj.total_paid AS total_paid,
    COALESCE(( SELECT sum(bp.booking_money_amount) AS sum
           FROM bmr_properties bp
          WHERE bp.bmr_id = b.id AND bp.status <> 'CANCELLED'::bmr_property_status), 0::numeric) + adj.booking_payable + COALESCE(( SELECT sum(dc.amount_due) AS sum
           FROM development_charges dc
          WHERE dc.bmr_id = b.id AND dc.status <> 'CANCELLED'::text), 0::numeric) + adj.dev_payable + COALESCE(( SELECT sum(
                CASE
                    WHEN rc.charge_type = 'ADJUSTMENT_DISCOUNT'::text THEN - rc.amount
                    ELSE rc.amount
                END) AS sum
           FROM registration_charges rc
          WHERE rc.bmr_id = b.id AND rc.status <> 'CANCELLED'::text), 0::numeric) + adj.reg_payable + COALESCE(( SELECT sum(i.amount) AS sum
           FROM installments i
          WHERE i.bmr_id = b.id AND i.status <> 'CANCELLED'::installment_status), 0::numeric) + adj.installments_payable + adj.total_payable - (COALESCE(( SELECT sum(pa.amount) AS sum
           FROM payment_allocations pa
          WHERE pa.bmr_id = b.id AND pa.status = 'ACTIVE'::allocation_status), 0::numeric) + adj.booking_paid + adj.installments_paid + adj.dev_paid + adj.reg_paid + adj.total_paid) AS remaining,
    COALESCE(( SELECT sum(pa.amount) AS sum
           FROM payment_allocations pa
             JOIN installments ii ON ii.id = pa.installment_id
          WHERE pa.bmr_id = b.id AND pa.status = 'ACTIVE'::allocation_status AND pa.allocation_type = 'INSTALLMENT'::allocation_type), 0::numeric) + adj.installments_paid AS installments_paid,
    COALESCE(( SELECT sum(pa.amount) AS sum
           FROM payment_allocations pa
          WHERE pa.bmr_id = b.id AND pa.status = 'ACTIVE'::allocation_status AND pa.allocation_type = 'DEV_CHARGE'::allocation_type), 0::numeric) + adj.dev_paid AS dev_charges_paid,
    COALESCE(( SELECT sum(pa.amount) AS sum
           FROM payment_allocations pa
          WHERE pa.bmr_id = b.id AND pa.status = 'ACTIVE'::allocation_status AND pa.allocation_type = 'REG_CHARGE'::allocation_type), 0::numeric) + adj.reg_paid AS reg_charges_paid,
    COALESCE(( SELECT sum(pa.amount) AS sum
           FROM payment_allocations pa
          WHERE pa.bmr_id = b.id AND pa.status = 'ACTIVE'::allocation_status AND pa.allocation_type = 'BOOKING'::allocation_type), 0::numeric) + adj.booking_paid AS booking_money_paid
   FROM bmr_accounts b
     LEFT JOIN LATERAL ( SELECT COALESCE(sum(fa.booking_money_payable_delta), 0::numeric) AS booking_payable,
            COALESCE(sum(fa.booking_money_paid_delta), 0::numeric) AS booking_paid,
            COALESCE(sum(fa.installments_payable_delta), 0::numeric) AS installments_payable,
            COALESCE(sum(fa.installments_paid_delta), 0::numeric) AS installments_paid,
            COALESCE(sum(fa.dev_charges_payable_delta), 0::numeric) AS dev_payable,
            COALESCE(sum(fa.dev_charges_paid_delta), 0::numeric) AS dev_paid,
            COALESCE(sum(fa.reg_charges_payable_delta), 0::numeric) AS reg_payable,
            COALESCE(sum(fa.reg_charges_paid_delta), 0::numeric) AS reg_paid,
            COALESCE(sum(fa.total_payable_delta), 0::numeric) AS total_payable,
            COALESCE(sum(fa.total_paid_delta), 0::numeric) AS total_paid
           FROM financial_adjustments fa
          WHERE fa.bmr_id = b.id) adj ON true;
;
-- ==== v_development_charges_with_payment_state ====
 SELECT dc.id,
    dc.bmr_id,
    dc.bmr_property_id,
    dc.label,
    dc.amount_due,
    dc.paid_amount,
    dc.amount_due - dc.paid_amount AS outstanding,
    dc.status,
    dc.created_at,
    dc.updated_at,
        CASE
            WHEN dc.status = 'CANCELLED'::text THEN 'CANCELLED'::text
            WHEN dc.paid_amount >= dc.amount_due THEN 'PAID'::text
            WHEN dc.paid_amount > 0::numeric THEN 'PARTIALLY_PAID'::text
            ELSE 'UNPAID'::text
        END AS payment_state,
    b.bmr_number,
    b.customer_id,
    c.full_name AS customer_name
   FROM development_charges dc
     JOIN bmr_accounts b ON b.id = dc.bmr_id
     JOIN customers c ON c.id = b.customer_id;
;
-- ==== v_installments_with_payment_state ====
 SELECT i.id,
    i.bmr_id,
    i.installment_no,
    i.amount,
    i.paid_amount,
    i.amount - i.paid_amount AS outstanding,
    i.status,
    i.created_at,
    i.updated_at,
        CASE
            WHEN i.status = 'CANCELLED'::installment_status THEN 'CANCELLED'::text
            WHEN i.paid_amount >= i.amount THEN 'PAID'::text
            ELSE 'UNPAID'::text
        END AS payment_state,
        CASE
            WHEN i.status = 'CANCELLED'::installment_status THEN 2
            WHEN i.paid_amount >= i.amount THEN 1
            ELSE 0
        END AS payment_priority,
    b.bmr_number,
    b.customer_id,
    c.full_name AS customer_name
   FROM installments i
     JOIN bmr_accounts b ON b.id = i.bmr_id
     JOIN customers c ON c.id = b.customer_id;
;
