"use client";

import { CaretRight, CircleNotch as Loader2, ListChecks } from "@phosphor-icons/react";
import Link, { useLinkStatus } from "next/link";

export interface HandoverStep {
  title: string;
  body: string;
}

export interface HandoverChecklistCopy {
  title: string;
  intro: string;
  steps: HandoverStep[];
  guideTitle: string;
  guideBody: string;
  guideLoading: string;
}

/**
 * "What you do now" for an application VIZA has filled in on the official
 * site: the numbered steps only the applicant can take (sign in, declare,
 * pay, book, attend), and a link to the full guide.
 */
export function HandoverChecklist({
  copy,
  guideHref,
  testId,
}: {
  copy: HandoverChecklistCopy;
  guideHref: string;
  testId: string;
}) {
  return (
    <section
      className="space-y-3 rounded-md border border-brand-200 bg-brand-50 p-4"
      aria-labelledby={`${testId}-title`}
      data-testid={testId}
    >
      <div className="flex items-center gap-2">
        <ListChecks className="h-5 w-5 shrink-0 text-brand-500" aria-hidden="true" />
        <h3 id={`${testId}-title`} className="text-sm font-semibold text-foreground">
          {copy.title}
        </h3>
      </div>
      <p className="text-sm leading-relaxed text-brand-950">{copy.intro}</p>
      <ol className="space-y-3">
        {copy.steps.map((step, index) => (
          <li key={step.title} className="flex gap-3">
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-500 text-xs font-semibold text-white"
              aria-hidden="true"
            >
              {index + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-foreground">{step.title}</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{step.body}</span>
            </span>
          </li>
        ))}
      </ol>
      <Link
        href={guideHref}
        className="group flex min-h-11 items-center gap-3 rounded-md border border-brand-200 bg-white p-3 transition-colors hover:bg-brand-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        data-testid={`${testId}-guide`}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-foreground">{copy.guideTitle}</span>
          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{copy.guideBody}</span>
        </span>
        <GuideLinkIndicator label={copy.guideLoading} />
      </Link>
    </section>
  );
}

/** Arrow that turns into a spinner while the guide loads. Must render inside the Link. */
function GuideLinkIndicator({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  return pending ? (
    <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-brand-500" role="status">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      <span>{label}</span>
    </span>
  ) : (
    <CaretRight
      className="h-4 w-4 shrink-0 text-brand-500 transition-transform group-hover:translate-x-0.5"
      aria-hidden="true"
    />
  );
}
