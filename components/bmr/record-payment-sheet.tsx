"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { getRecordPaymentInitialData } from "@/app/actions/payment";
import type { RecordPaymentInitialData } from "@/app/actions/payment";
import { CenteredDialog } from "@/components/ui/dialog";
import { RecordPaymentWizard } from "@/components/payment/record-wizard";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/feedback";

interface RecordPaymentSheetProps {
  open: boolean;
  onClose: () => void;
  bmrId: string;
  originatingInstallmentId?: string;
}

export function RecordPaymentSheet({ open, onClose, bmrId, originatingInstallmentId }: RecordPaymentSheetProps) {
  const [initialData, setInitialData] = useState<RecordPaymentInitialData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedBmrId = useRef<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await getRecordPaymentInitialData(bmrId);
    if (result.ok) {
      setInitialData(result.data);
      loadedBmrId.current = bmrId;
    } else {
      setError(result.error.message);
    }
    setLoading(false);
  }, [bmrId]);

  useEffect(() => {
    if (open) {
      if (!initialData || loadedBmrId.current !== bmrId) {
        loadData();
      }
    }
  }, [open, initialData, bmrId, loadData]);

  if (!open) return null;

  let content: React.ReactNode;
  if (loading) {
    content = (
      <div className="flex items-center justify-center h-64">
        <Spinner />
      </div>
    );
  } else if (error) {
    content = (
      <div className="space-y-4 px-4 py-4 text-center">
        <p className="text-danger text-sm">{error}</p>
        <Button variant="secondary" onClick={loadData}>
          Retry
        </Button>
      </div>
    );
  } else if (initialData) {
    content = (
      <RecordPaymentWizard
        initial={{
          bmrId: initialData.bmrId,
          bmrNumber: initialData.bmrNumber,
          customerName: initialData.customerName,
          projectName: initialData.projectName,
          scheduleSource: initialData.scheduleSource,
          ledger: initialData.ledger,
          targets: initialData.targets,
        }}
        originatingInstallmentId={originatingInstallmentId}
      />
    );
  } else {
    content = null;
  }

  return (
    <CenteredDialog
      open={open}
      onClose={onClose}
      title="Record Payment"
      maxWidth="max-w-3xl"
    >
      {content}
    </CenteredDialog>
  );
}