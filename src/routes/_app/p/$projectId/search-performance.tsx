import {
  createFileRoute,
  stripSearchParams,
  useNavigate,
} from "@tanstack/react-router";
import { SearchPerformancePage } from "@/client/features/search-performance/SearchPerformancePage";
import { googleConnectionOptions } from "@/client/features/integrations/googleProviders";
import { reportQueryOptions } from "@/client/features/search-performance/searchPerformanceQueries";
import {
  SEARCH_PERFORMANCE_DEFAULT_PAGE_SIZE,
  searchPerformanceSearchSchema,
} from "@/types/schemas/search-performance";
import { pageHead } from "@/client/lib/pageHead";
import { queryClient } from "@/client/tanstack-db/queryClient";

export const Route = createFileRoute("/_app/p/$projectId/search-performance")({
  head: () => pageHead("GSC Insights"),
  validateSearch: searchPerformanceSearchSchema,
  loaderDeps: ({ search }) => ({
    range: search.range ?? "last_28_days",
    type: search.type ?? "web",
    hasExtraFilters: Boolean(
      search.device ||
      search.country ||
      search.brand ||
      search.pageText ||
      search.queryText,
    ),
  }),
  loader: ({ params, deps }) => {
    if (typeof window === "undefined") return;
    void queryClient.prefetchQuery(
      googleConnectionOptions("gsc", params.projectId),
    );
    if (!deps.hasExtraFilters) {
      void queryClient.prefetchQuery(
        reportQueryOptions(params.projectId, {
          searchType: deps.type,
          dateRange: deps.range,
        }),
      );
    }
  },
  search: {
    middlewares: [
      stripSearchParams({
        tab: "striking",
        range: "last_28_days",
        page: 1,
        size: SEARCH_PERFORMANCE_DEFAULT_PAGE_SIZE,
      }),
    ],
  },
  component: SearchPerformanceRoute,
});

function SearchPerformanceRoute() {
  const { projectId } = Route.useParams();
  const navigate = useNavigate({ from: Route.fullPath });
  const search = Route.useSearch();
  return (
    <SearchPerformancePage
      projectId={projectId}
      search={search}
      onSearchChange={(update) => {
        void navigate({
          search: (prev) => ({ ...prev, ...update }),
          replace: true,
        });
      }}
    />
  );
}
