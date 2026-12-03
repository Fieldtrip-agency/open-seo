import { useState } from "react";
import {
  createFileRoute,
  stripSearchParams,
  useNavigate,
} from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { TrackerListPage } from "@/client/features/rank-tracking/optic/TrackerListPage";
import { TrackerFormDialog } from "@/client/features/rank-tracking/optic/TrackerFormDialog";
import { rankTrackingListSearchSchema } from "@/types/schemas/rank-tracking-search";
import { queryClient } from "@/client/tanstack-db/queryClient";
import {
  getRankTrackingConfigs,
  getRankTrackingConfigSummaries,
} from "@/serverFunctions/rank-tracking";

export const Route = createFileRoute("/_app/p/$projectId/rank-tracking/")({
  validateSearch: rankTrackingListSearchSchema,
  loader: ({ params }) => {
    if (typeof window === "undefined") return;
    void queryClient.prefetchQuery({
      queryKey: ["rankTrackingConfigSummaries", params.projectId],
      queryFn: () =>
        getRankTrackingConfigSummaries({
          data: { projectId: params.projectId },
        }),
    });
    void queryClient.prefetchQuery({
      queryKey: ["rankTrackingConfigs", params.projectId],
      queryFn: () =>
        getRankTrackingConfigs({ data: { projectId: params.projectId } }),
    });
  },
  // The project switcher keeps this page; a pending search must not follow.
  remountDeps: ({ params }) => params.projectId,
  search: {
    middlewares: [stripSearchParams({ q: "" })],
  },
  component: RankTrackingIndex,
});

function RankTrackingIndex() {
  const { projectId } = Route.useParams();
  const navigate = useNavigate();
  const search = Route.useSearch();
  const queryClient = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);

  const invalidateConfigs = () => {
    void queryClient.invalidateQueries({
      queryKey: ["rankTrackingConfigs", projectId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["rankTrackingConfigSummaries", projectId],
    });
  };

  return (
    <>
      <TrackerListPage
        projectId={projectId}
        search={search}
        onSearchChange={(next) => {
          void navigate({
            from: Route.fullPath,
            search: next,
            replace: true,
          });
        }}
        onAddDomain={() => setShowAdd(true)}
      />
      {showAdd ? (
        <TrackerFormDialog
          projectId={projectId}
          existingConfig={null}
          onClose={() => setShowAdd(false)}
          onConfigCreated={invalidateConfigs}
          onSaved={(createdConfigId) => {
            setShowAdd(false);
            invalidateConfigs();
            if (createdConfigId) {
              void navigate({
                to: "/p/$projectId/rank-tracking/$configId",
                params: { projectId, configId: createdConfigId },
              });
            }
          }}
        />
      ) : null}
    </>
  );
}
