"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { landRegistrationCreateAction } from "@/app/actions/landRegistration";
import { searchLedgerAction } from "@/app/actions/search";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea, ActionError } from "@/components/ui/input";
import { formatFileSize } from "@/utils/format";

const UNITS = ["katha", "decimal", "satak", "square_feet", "square_meter", "bigha", "acre"];

export function CreateLandRegistrationForm() {
  const router = useRouter();
  const [deedNumber, setDeedNumber] = useState("");
  const [registrationDate, setRegistrationDate] = useState("");
  const [purchaserName, setPurchaserName] = useState("");
  const [sellerName, setSellerName] = useState("");
  const [plotSize, setPlotSize] = useState("");
  const [plotSizeUnit, setPlotSizeUnit] = useState("katha");
  const [notes, setNotes] = useState("");

  const [bmr, setBmr] = useState<{ bmrId: string; bmrNumber: number } | null>(null);
  const [bmrQuery, setBmrQuery] = useState("");
  const [bmrResults, setBmrResults] = useState<{ bmr_id: string; bmr_number: number; remaining: number }[]>([]);
  const [searching, setSearching] = useState(false);

  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function searchBmr() {
    if (!bmrQuery.trim()) return;
    setSearching(true);
    setError(null);
    const result = await searchLedgerAction(bmrQuery.trim(), { pageSize: 8 });
    if (!result.ok) {
      setSearching(false);
      setError(result.error.message);
      return;
    }
    setBmrResults(result.data);
    setSearching(false);
  }

  function pickFile(f: File | null) {
    setError(null);
    if (!f) {
      setFile(null);
      return;
    }
    const allowed = ["image/jpeg", "image/png", "application/pdf"];
    if (!allowed.includes(f.type)) {
      setError("Only JPG, PNG or PDF files are allowed.");
      return;
    }
    if (f.size > 5 * 1024 * 1024) {
      setError("File must be 5 MB or smaller.");
      return;
    }
    setFile(f);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!bmr) {
      setError("Select a BMR account first.");
      return;
    }
    setBusy(true);
    setError(null);

    const result = await landRegistrationCreateAction({
      deedNumber,
      registrationDate,
      bmrId: bmr.bmrId,
      purchaserName,
      sellerName,
      plotSize,
      plotSizeUnit,
      notes: notes.trim() || null,
    });
    if (!result.ok) {
      setBusy(false);
      setError(result.error.message);
      return;
    }

    if (file) {
      const formData = new FormData();
      formData.set("registrationId", result.data.registrationId);
      formData.set("file", file);
      const response = await fetch("/api/land-registrations/documents/upload", { method: "POST", body: formData });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setBusy(false);
        setError(body?.error ?? "Registration created but the document upload failed.");
        return;
      }
    }

    router.push("/land-registration");
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="rounded-lg border border-edge bg-surface p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Deed number *">
            <Input value={deedNumber} onChange={(e) => setDeedNumber(e.target.value)} placeholder="e.g. 235/2024" required />
          </Field>
          <Field label="Date of registration *">
            <Input type="date" value={registrationDate} onChange={(e) => setRegistrationDate(e.target.value)} required />
          </Field>
          <Field label="Purchaser name *">
            <Input value={purchaserName} onChange={(e) => setPurchaserName(e.target.value)} placeholder="Name on the deed" required />
          </Field>
          <Field label="Seller name *">
            <Input value={sellerName} onChange={(e) => setSellerName(e.target.value)} placeholder="Name of the seller" required />
          </Field>
          <Field label="Plot size *" hint="Positive number">
            <Input type="number" min="0.01" step="0.01" value={plotSize} onChange={(e) => setPlotSize(e.target.value)} placeholder="0.00" required />
          </Field>
          <Field label="Plot size unit *">
            <Select value={plotSizeUnit} onChange={(e) => setPlotSizeUnit(e.target.value)}>
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Notes" className="sm:col-span-2">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes" />
          </Field>
        </div>
      </div>

      <div className="rounded-lg border border-edge bg-surface p-5">
        <div className="space-y-3">
          {bmr ? (
            <div className="flex items-center justify-between rounded-md border border-edge px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-foreground">BMR #{bmr.bmrNumber}</p>
              </div>
              <button type="button" className="text-xs text-muted underline underline-offset-4 hover:text-foreground" onClick={() => setBmr(null)}>
                Change
              </button>
            </div>
          ) : (
            <>
              <div className="flex gap-2">
                <Field label="BMR number *" className="flex-1">
                  <Input
                    placeholder="Enter BMR number (e.g. 506)"
                    value={bmrQuery}
                    onChange={(e) => setBmrQuery(e.target.value)}
                    inputMode="numeric"
                  />
                </Field>
                <Button type="button" variant="secondary" className="mt-6" disabled={searching} onClick={searchBmr}>
                  {searching ? "Searching…" : "Find"}
                </Button>
              </div>
              {bmrResults.length > 0 ? (
                <ul className="divide-y divide-edge rounded-md border border-edge">
                  {bmrResults.map((r) => (
                    <li key={r.bmr_id}>
                      <button
                        type="button"
                        onClick={() => {
                          setBmr({ bmrId: r.bmr_id, bmrNumber: r.bmr_number });
                          setBmrResults([]);
                          setBmrQuery("");
                        }}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm hover:bg-surface-muted"
                      >
                        <span className="font-semibold text-foreground">BMR {r.bmr_number}</span>
                        <span className="text-xs text-muted">Remaining ৳{r.remaining.toLocaleString("en-IN")}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : bmrQuery.trim() && !searching ? (
                <p className="text-xs text-muted">No matching BMR.</p>
              ) : null}
            </>
          )}
        </div>
      </div>

      <div className="rounded-lg border border-edge bg-surface p-5">
        <Field label="Deed document" hint="JPG, PNG or PDF, up to 5 MB">
          <input
            type="file"
            accept=".jpg,.jpeg,.png,.pdf"
            onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
            className="block w-full text-sm text-muted file:mr-3 file:rounded-md file:border file:border-edge file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground hover:file:bg-surface-muted"
          />
          {file ? (
            <p className="mt-1 text-xs text-muted">
              {file.name} · {formatFileSize(file.size)}
            </p>
          ) : null}
        </Field>
      </div>

      <ActionError error={error} />
      <div className="flex items-center justify-between border-t border-edge pt-4">
        <Button type="button" variant="secondary" onClick={() => router.back()}>
          Back
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save Registration"}
        </Button>
      </div>
    </form>
  );
}
