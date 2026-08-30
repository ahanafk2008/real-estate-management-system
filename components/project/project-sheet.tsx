"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { projectCreateAction, projectUpdateAction } from "@/app/actions/project";
import type { ActionResult } from "@/lib/server/errors";
import type { ProjectStatus } from "@/lib/supabase/types";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, ActionError } from "@/components/ui/input";

export interface ProjectFormValue {
  id: string;
  name: string;
  location: string | null;
  status: ProjectStatus;
}

const initialState: ActionResult<{ projectId: string }> = {
  ok: false,
  error: { code: "VALIDATION", message: "" },
};

function ProjectSheet({
  project,
  open,
  onClose,
}: {
  project?: ProjectFormValue;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(
    project ? projectUpdateAction : projectCreateAction,
    initialState
  );
  const errorMessage = state && !state.ok ? (state.error?.message ?? null) : null;

  useEffect(() => {
    if (state.ok) {
      onClose();
      router.refresh();
    }
  }, [state, onClose, router]);

  return (
    <CenteredDialog
      open={open}
      onClose={onClose}
      maxWidth="max-w-lg"
      title={project ? "Edit project" : "New project"}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="project-form" disabled={pending}>
            {project ? "Save" : "Create"}
          </Button>
        </>
      }
    >
      <form id="project-form" action={formAction} className="space-y-4">
        {project ? <input type="hidden" name="id" value={project.id} /> : null}
        <Field label="Name" error={errorMessage}>
          <Input name="name" maxLength={200} required defaultValue={project?.name ?? ""} />
        </Field>
        <Field label="Location">
          <Input name="location" maxLength={200} defaultValue={project?.location ?? ""} />
        </Field>
        <Field label="Status">
          <Select name="status" defaultValue={project?.status ?? "ACTIVE"}>
            <option value="ACTIVE">ACTIVE</option>
            <option value="ARCHIVED">ARCHIVED</option>
          </Select>
        </Field>
        <ActionError error={errorMessage} />
      </form>
    </CenteredDialog>
  );
}

export function ProjectCreateButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        New Project
      </Button>
      <ProjectSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function ProjectEditButton({ project }: { project: ProjectFormValue }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Edit
      </Button>
      <ProjectSheet project={project} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
