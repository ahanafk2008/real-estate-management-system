-- 00003: BMR number sequence (REQ 4 final confirmation).
--
-- Rules enforced by design (docs/FINANCIAL_RULES.md section 1):
--   * START WITH 100, NO MAXVALUE (continues 1001, 1002, ... with no
--     structural change).
--   * Numbers are consumed atomically via nextval() inside create_bmr, so
--     concurrent creations can never receive the same number; the UNIQUE
--     index on bmr_accounts.bmr_number is the backstop.
--   * Numbers are never reused: a cancelled BMR keeps its number and a
--     rolled-back creation leaves a harmless gap.
--   * The sequence is NOT tied to a column via OWNED BY so data import can
--     freely setval() it without touching column defaults.
create sequence if not exists public.bmr_number_seq
  start with 100
  increment by 1
  no minvalue
  no maxvalue
  cache 1;
