import { ExternalLink } from "lucide-react";

type ReportIssueLinkProps = {
  source?: "web" | "macos";
};

export default function ReportIssueLink({ source = "web" }: ReportIssueLinkProps) {
  return (
    <a
      className="report-issue-link"
      href={`https://rupayon-mission-control.rupayon123.chatgpt.site/report?project=arduino-blocks-lab&source=${source}`}
      target="_blank"
      rel="noreferrer"
    >
      Report an issue <ExternalLink size={15} aria-hidden="true" />
    </a>
  );
}
