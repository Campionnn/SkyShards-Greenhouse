import { createBrowserRouter, RouterProvider, Navigate, useSearchParams } from "react-router-dom";
import { Suspense, lazy } from "react";
import { Layout } from "./components";
import { GridStateProvider, GreenhouseDataProvider, LockedPlacementsProvider, DesignerProvider, InfoModalProvider } from "./context";
import { usePageTitle, usePreloadGroundImages } from "./hooks";
import { ToastProvider } from "./components";
import { CropMutationInfoModal } from "./components/calculator/CropMutationInfoModal";

const CalculatorPage = lazy(() => import("./pages/CalculatorPage").then((module) => ({ default: module.CalculatorPage })));
const DesignerPage = lazy(() => import("./pages/DesignerPage").then((module) => ({ default: module.DesignerPage })));
const SimulatorPage = lazy(() => import("./pages/SimulatorPage").then((module) => ({ default: module.SimulatorPage })));
const GuidePage = lazy(() => import("./pages/GuidePage").then((module) => ({ default: module.GuidePage })));
const FlowsPage = lazy(() => import("./pages/FlowsPage").then((module) => ({ default: module.FlowsPage })));
const FlowDetailPage = lazy(() => import("./pages/FlowDetailPage").then((module) => ({ default: module.FlowDetailPage })));
const FlowsAdminPage = lazy(() => import("./pages/FlowsAdminPage").then((module) => ({ default: module.FlowsAdminPage })));
const AuthCallbackPage = lazy(() => import("./pages/AuthCallbackPage").then((module) => ({ default: module.AuthCallbackPage })));
const AboutPage = lazy(() => import("./pages/AboutPage").then((module) => ({ default: module.AboutPage })));
const AgentPage = lazy(() => import("./pages/AgentPage").then((module) => ({ default: module.AgentPage })));
const ContactPage = lazy(() => import("./pages/ContactPage").then((module) => ({ default: module.ContactPage })));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const WikiPage = lazy(() => import("./pages/WikiPage").then((module) => ({ default: module.WikiPage })));
const ShortLinkRedirect = lazy(() => import("./pages/ShortLinkRedirect").then((module) => ({ default: module.ShortLinkRedirect })));
const DiscordRedirect = lazy(() => import("./pages/DiscordRedirect").then((module) => ({ default: module.DiscordRedirect })));

// Local-only dev pages (e.g. the /design gallery): files in src/dev-local/ (not in git) that
// export `path` and a default component. Dev builds only; production never bundles them.
const devLocalRoutes = import.meta.env.DEV
  ? Object.entries(import.meta.glob<{ path: string; default: React.ComponentType }>("./dev-local/*.tsx", { eager: true })).map(([, m]) => ({ path: m.path, element: <m.default /> }))
  : [];

// The home page is the Layouts ranking (FlowsPage). Old designer share links (/?layout=X) still go
// to /designer?layout=X.
const IndexRouteWithRedirect: React.FC = () => {
  const [searchParams] = useSearchParams();
  const layoutCode = searchParams.get("layout");
  
  if (layoutCode) {
    return <Navigate to={`/designer?layout=${layoutCode}`} replace />;
  }
  
  return (
    <Suspense fallback={<LoadingSpinner />}>
      <FlowsPage />
    </Suspense>
  );
};

// The ranking used to live at /flows: keep its query (board, sort, filters) on the way home.
// Production 301s at the edge (src/seo/routes.ts); this covers dev, preview and GitHub Pages.
const OldFlowsRedirect: React.FC = () => {
  const [searchParams] = useSearchParams();
  const query = searchParams.toString();
  return <Navigate to={query ? `/?${query}` : "/"} replace />;
};

const LoadingSpinner = () => (
  <div className="flex items-center justify-center py-12">
    <div className="w-6 h-6 border-2 border-emerald-500/20 border-t-emerald-500 rounded-full animate-spin" />
  </div>
);

const AppWithProviders = () => {
  usePageTitle();
  usePreloadGroundImages();
  return <Layout />;
};

const ProtectedLayout = () => {
  return (
    <GreenhouseDataProvider>
      <GridStateProvider>
        <LockedPlacementsProvider>
          <DesignerProvider>
            <InfoModalProvider>
              <AppWithProviders />
              <CropMutationInfoModal />
            </InfoModalProvider>
          </DesignerProvider>
        </LockedPlacementsProvider>
      </GridStateProvider>
    </GreenhouseDataProvider>
  );
};

const router = createBrowserRouter([
  {
    path: "/",
    element: <ProtectedLayout />,
    children: [
      {
        index: true,
        element: <IndexRouteWithRedirect />,
      },
      {
        path: "calculator",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <CalculatorPage />
          </Suspense>
        ),
      },
      {
        path: "designer",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <DesignerPage />
          </Suspense>
        ),
      },
      {
        path: "simulator",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <SimulatorPage />
          </Suspense>
        ),
      },
      {
        path: "flows",
        element: <OldFlowsRedirect />,
      },
      {
        // Moderation, reached by URL only (before flows/:id).
        path: "flows/admin",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <FlowsAdminPage />
          </Suspense>
        ),
      },
      {
        path: "flows/:id",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <FlowDetailPage />
          </Suspense>
        ),
      },
      {
        path: "auth/callback",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <AuthCallbackPage />
          </Suspense>
        ),
      },
      {
        path: "guide",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <GuidePage />
          </Suspense>
        ),
      },
      {
        path: "wiki",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <WikiPage />
          </Suspense>
        ),
      },      {
        path: "wiki/:slug",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <WikiPage />
          </Suspense>
        ),
      },
      {
        path: "ai",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <AgentPage />
          </Suspense>
        ),
      },
      {
        path: "about",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <AboutPage />
          </Suspense>
        ),
      },
      {
        path: "contact",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <ContactPage />
          </Suspense>
        ),
      },
      {
        path: "privacy-policy",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <PrivacyPolicy />
          </Suspense>
        ),
      },
      {
        // The header/footer Discord link. Production 301s at the edge (src/seo/routes.ts); this
        // route is what hosts that serve the SPA use (dev, preview, GitHub Pages).
        path: "discord",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <DiscordRedirect />
          </Suspense>
        ),
      },
      ...devLocalRoutes,
      {
        // /gloomgourd -> /wiki/gloomgourd; any other unknown path -> /.
        path: "*",
        element: (
          <Suspense fallback={<LoadingSpinner />}>
            <ShortLinkRedirect />
          </Suspense>
        ),
      },
    ],
  },
]);

const App = () => {
  return (
    <ToastProvider>
      <RouterProvider router={router} />
    </ToastProvider>
  );
};

export default App;
