import { createFileRoute, Outlet } from "@tanstack/react-router";
import { AiResearchSetupGate } from "@/client/features/ai-visibility/AiResearchSetupGate";
import { ProjectWebsiteGate } from "@/client/features/projects/ProjectWebsiteGate";
import { prefetchAiVisibilityData } from "@/client/lib/idlePrefetch";
import { pageHead } from "@/client/lib/pageHead";

export const Route = createFileRoute("/_app/p/$projectId/ai-visibility")({
  head: () => pageHead("Prompt Tracking"),
  // Start setup, tracker, trend, and the latest run's rows together on link
  // intent and full load, eliminating the tracker -> results waterfall.
  loader: ({ params }) => {
    prefetchAiVisibilityData(params.projectId);
  },
  component: AiVisibilityLayout,
});

function AiVisibilityLayout() {
  const { projectId } = Route.useParams();
  return (
    // Each page owns its scroll (Optic's PageFrame); the gates' own screens
    // get the page's gutter from the area stylesheet.
    <div className="o-area-ai-visibility" key={projectId}>
      <ProjectWebsiteGate projectId={projectId}>
        <AiResearchSetupGate projectId={projectId}>
          <Outlet />
        </AiResearchSetupGate>
      </ProjectWebsiteGate>
    </div>
  );
}
