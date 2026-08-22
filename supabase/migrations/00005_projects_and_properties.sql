-- 00005: projects, properties (plots).
--
-- The company may have multiple projects (REQ 7); a purchase in another
-- project is handled by a NEW BMR in that project, so no cross-project BMR
-- movement is modelled.
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  location text,
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'ARCHIVED')),
  deleted_at timestamptz,
  deleted_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.projects enable row level security;

create unique index idx_projects_name on public.projects (name);

-- properties: inventory of plots/units. Each plot is its own row; two plots of
-- the same BMR stay separate rows. Plots ever referenced by a bmr_properties
-- row are permanent (FK restrict). Soft-delete allowed for AVAILABLE plots.
create table public.properties (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete restrict,
  plot_number text not null,
  size numeric(14, 2),
  size_unit text,
  price numeric(14, 2) not null default 0 check (price >= 0),
  status public.property_status not null default 'AVAILABLE',
  map_row int,
  map_col int,
  map_polygon jsonb,
  notes text,
  deleted_at timestamptz,
  deleted_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.properties enable row level security;

-- Plot number is unique per project among live rows (business identity).
create unique index idx_prop_project_plot on public.properties (project_id, plot_number) where deleted_at is null;
create index idx_prop_status on public.properties (status);
