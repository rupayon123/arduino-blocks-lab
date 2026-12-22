import { ExternalLink, Ticket } from "lucide-react";

type ReportIssueLinkProps = {
  source?: "web" | "macos";
};

export default function ReportIssueLink({ source = "web" }: ReportIssueLinkProps) {
  const isWeb = source === "web";
  const ReportIcon = isWeb ? Ticket : ExternalLink;
  return (
    <a
      className="report-issue-link"
      href={`https://rupayon-mission-control.rupayon123.chatgpt.site/report?project=arduino-blocks-lab&source=${source}`}
      aria-haspopup={isWeb ? "dialog" : undefined}
      target={isWeb ? undefined : "_blank"}
      rel="noreferrer"
    >
      Report an issue <ReportIcon size={15} aria-hidden="true" />
    </a>
  );
}
