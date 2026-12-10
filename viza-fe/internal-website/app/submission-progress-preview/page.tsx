"use client";

import { useMemo, useState } from "react";
import { WaitingCard, type SubmissionVisualStatus } from "@/app/client/application/_components/result-cards/WaitingCard";
import { RUN_PROGRESS_FLOW_IDS, runFlowCheckpointKeys } from "@/lib/submission-checkpoints";

/** One application per flow, with the country/visa type the portal uses. */
const FLOWS: { id: string; label: string; country: string; visaType: string }[] = [
  { id: "ds160", label: "US DS-160", country: "US", visaType: "DS160" },
  { id: "france", label: "France", country: "FR", visaType: "EU_SCHENGEN_C_SHORT_STAY" },
  { id: "uk", label: "UK", country: "UK", visaType: "UK_STANDARD_VISITOR" },
  { id: "ph_etravel", label: "Philippines eTravel", country: "PH", visaType: "PH_ETRAVEL_ARRIVAL_CARD" },
  { id: "sgac", label: "Singapore SGAC", country: "SG", visaType: "SG_ARRIVAL_CARD" },
  { id: "mdac", label: "Malaysia MDAC", country: "MY", visaType: "MY_MDAC_ARRIVAL_CARD" },
  { id: "tdac", label: "Thailand TDAC", country: "TH", visaType: "TH_TDAC_ARRIVAL_CARD" },
  { id: "vn_prearrival", label: "Vietnam pre-arrival", country: "VN", visaType: "VN_PREARRIVAL_DECLARATION" },
  { id: "vn_evisa", label: "Vietnam e-Visa", country: "VN", visaType: "VN_E_VISA" },
  { id: "indonesia", label: "Indonesia e-VOA", country: "ID", visaType: "ID_B1_EVOA" },
  { id: "kr_arrival_card", label: "Korea e-Arrival", country: "KR", visaType: "KR_E_ARRIVAL_CARD" },
  { id: "tw_entry_permit", label: "Taiwan entry permit", country: "TW", visaType: "TW_ENTRY_PERMIT" },
  { id: "ke_eta", label: "Kenya eTA", country: "KE", visaType: "KE_ETA" },
  { id: "jp_vjw", label: "Japan VJW", country: "JP", visaType: "JP_VISIT_JAPAN_WEB" },
];

const FIXED_STAGES: Record<string, string[]> = {
  ds160: ["ceac_starting", "ceac_session_ready", "ceac_page:passport", "ceac_page:review", "ceac_page:confirmation"],
  france: ["loading_official_account", "running_official_portal", "fv_stage:step2", "fv_stage:step6", "fv_stage:finalize"],
  uk: ["gov_uk_automation", "uk_registering", "uk_signed_in", "uk_page:standardApplicantsEmail", "uk_page:declaration"],
};

/**
 * Development preview of the submission progress card for every flow, driven
 * by the same checkpoint tables the live card uses. Production returns 404
 * (see layout.tsx).
 */
export default function SubmissionProgressPreviewPage() {
  const [flowId, setFlowId] = useState(FLOWS[0].id);
  const [status, setStatus] = useState<SubmissionVisualStatus>("running");
  const flow = FLOWS.find((candidate) => candidate.id === flowId) ?? FLOWS[0];
  const stages = useMemo(() => {
    if (FIXED_STAGES[flow.id]) return FIXED_STAGES[flow.id];
    if (!RUN_PROGRESS_FLOW_IDS.includes(flow.id)) return [];
    return runFlowCheckpointKeys(flow.id);
  }, [flow.id]);
  const [stageIndex, setStageIndex] = useState(0);
  const stage = stages[Math.min(stageIndex, Math.max(0, stages.length - 1))] ?? null;
  const [startedAt] = useState(() => new Date(Date.now() - 95_000).toISOString());

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <h1 className="text-lg font-semibold">Submission progress preview</h1>
      <div className="flex flex-wrap gap-3 text-sm">
        <label className="flex items-center gap-2">
          Flow
          <select
            data-testid="preview-flow"
            className="rounded border px-2 py-1"
            value={flowId}
            onChange={(event) => {
              setFlowId(event.target.value);
              setStageIndex(0);
            }}
          >
            {FLOWS.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>{candidate.label}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          Status
          <select
            data-testid="preview-status"
            className="rounded border px-2 py-1"
            value={status}
            onChange={(event) => setStatus(event.target.value as SubmissionVisualStatus)}
          >
            {["queued", "running", "stalled"].map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          Checkpoint
          <select
            data-testid="preview-stage"
            className="rounded border px-2 py-1"
            value={stageIndex}
            onChange={(event) => setStageIndex(Number(event.target.value))}
          >
            {stages.map((value, index) => (
              <option key={value} value={index}>{value}</option>
            ))}
          </select>
        </label>
      </div>
      <WaitingCard
        key={`${flow.id}:${status}`}
        status={status}
        country={flow.country}
        visaType={flow.visaType}
        queueStage={stage}
        startedAt={startedAt}
        progressCycleKey={`preview:${flow.id}`}
        resetProgressOnMount
      />
    </main>
  );
}
