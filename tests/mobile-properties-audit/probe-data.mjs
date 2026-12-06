// READ-ONLY fixture probe for the Properties mobile audit.
// Uses the local Supabase REST API with the service-role key read from .env.local.
// Only GET/HEAD requests; nothing is written to the database.
import fs from 'node:fs';

const env = {};
for (const line of fs.readFileSync('e:\\real-estate-management-system\\.env.local', 'utf8').split(/\r?\n/)) {
  const t = line.trim();
  if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const i = t.indexOf('=');
  env[t.slice(0, i).trim()] = t.slice(i + 1).trim();
}
const BASE = env.NEXT_PUBLIC_SUPABASE_URL.replace(':54999', ':54999'); // API host from config.toml
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;

async function rest(path) {
  const res = await fetch(`${BASE}/rest/v1${path}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${await res.text()}`);
  return res.json();
}

const props = await rest('/properties?select=id,plot_number,status,size,size_unit,price,notes,map_polygon,project_id,deleted_at&limit=500');
const live = props.filter((p) => !p.deleted_at);
const projects = await rest('/projects?select=id,name,status,deleted_at&limit=200');
const bmrProps = await rest('/bmr_properties?select=id,bmr_id,property_id,status&limit=500');

const byLen = (key) => live.slice().sort((a, b) => String(b[key] ?? '').length - String(a[key] ?? '').length).slice(0, 5);
console.log('total rows:', props.length, '| live:', live.length, '| deleted:', props.length - live.length);
console.log('status counts:', JSON.stringify(live.reduce((m, p) => ((m[p.status] = (m[p.status] || 0) + 1), m), {})));
console.log('longest plot_number:', byLen('plot_number').map((p) => `${p.plot_number}(${p.plot_number.length})`).join(' | '));
console.log('longest size_unit:', byLen('size_unit').map((p) => `${p.size_unit}(${String(p.size_unit).length})`).join(' | '));
console.log('longest notes:', byLen('notes').map((p) => `${String(p.notes).length}ch`).join(' | '));
console.log('projects:', projects.filter((p) => !p.deleted_at).map((p) => `${p.name} (${p.id.slice(0, 8)}) L=${p.name.length}`).join(' | '));
const linked = new Set(bmrProps.filter((l) => l.status === 'ACTIVE').map((l) => l.property_id));
console.log('properties with ACTIVE bmr link:', linked.size, '/ live:', live.length);
console.log('polygon present:', live.filter((p) => p.map_polygon).length, '| null:', live.filter((p) => !p.map_polygon).length);
// A few candidate ids for deep testing
console.log('sample linked ids:', live.filter((p) => linked.has(p.id)).slice(0, 3).map((p) => `${p.plot_number}:${p.id}`).join(' '));
console.log('sample unlinked ids:', live.filter((p) => !linked.has(p.id)).slice(0, 3).map((p) => `${p.plot_number}:${p.id}`).join(' '));
