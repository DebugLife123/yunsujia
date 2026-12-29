import BusinessStyleSubmissionsPage from './pages/BusinessStyleSubmissionsPage';
import CreditsPage from './pages/CreditsPage';
import PaymentResultPage from './pages/PaymentResultPage';
import AdminCreditsPage from './pages/AdminCreditsPage';
import MyInquiriesPage from './pages/MyInquiriesPage';
import InspirationSubmissionsPage from './pages/InspirationSubmissionsPage';
import AdminBudgetSettingsPage from './pages/AdminBudgetSettingsPage';
import AdminPlatformContactPage from './pages/AdminPlatformContactPage';
import AdminStyleMaterialsPage from './pages/AdminStyleMaterialsPage';
import AdminInspirationPage from './pages/AdminInspirationPage';
import AdminUserOperationsPage from './pages/AdminUserOperationsPage';
import AdminDashboardPage from './pages/AdminDashboardPage';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar';
import DesignerPlanPage from './pages/DesignerPlanPage';
import BrandTransition from './components/BrandTransition';
import LandingPage from './pages/LandingPage';
import LegalDocumentPage from './pages/LegalDocumentPage';
import InspirationPage from './pages/InspirationPage';
import WorkspacePage from './pages/WorkspacePage';
import ProjectsPage from './pages/ProjectsPage';
import MaterialsPage from './pages/MaterialsPage';
import CompanyDirectoryPage from './pages/CompanyDirectoryPage';
import CaseCatalogPage from './pages/CaseCatalogPage';
import BudgetDetailsPage from './pages/BudgetDetailsPage';
import BudgetPage from './pages/BudgetPage';
import SubscriptionPage from './pages/SubscriptionPage';
import BusinessPage from './pages/BusinessPage';
import LoginPage from './pages/LoginPage';
import DemoLoginPage from './pages/DemoLoginPage';
import AdminLoginPage from './pages/AdminLoginPage';
import AdminPage from './pages/AdminPage';
import AdminAssetsPage from './pages/AdminAssetsPage';
import AdminAuditPage from './pages/AdminAuditPage';
import AdminMarketplacePage from './pages/AdminMarketplacePage';
import AdminCompanyDetailPage from './pages/AdminCompanyDetailPage';
import CompanyPage from './pages/CompanyPage';
import BusinessStylesPage from './pages/BusinessStylesPage';

import AdminAiStudioPage from './pages/AdminAiStudioPage';
const StudioPreview = lazy(() => import('./features/aiStudio/StudioPreview'));

import CanvasPage from './pages/CanvasPage';
import NotificationsPage from './pages/NotificationsPage';
import ProfilePage from './pages/ProfilePage';
import { safeLoginDestination } from './utils/loginDestination';
import { useAppStore } from './stores/appStore';
import './App.css';
import './ConsumerLayout.css';
import AdminSubscriptionOrdersPage from './pages/AdminSubscriptionOrdersPage';
import AdminSaasPlansPage from './pages/AdminSaasPlansPage';
import AdminResellersPage from './pages/AdminResellersPage';
import SalesLeadsPage from './pages/SalesLeadsPage';
import ResellerContractsPage from './pages/ResellerContractsPage';
import ResellerPortalLayout from './components/ResellerPortalLayout';
import ResellerProfilePage from './pages/ResellerProfilePage';
import ResellerRevenuePage from './pages/ResellerRevenuePage';
import ResellerExitPage from './pages/ResellerExitPage';
import CityManagementPage from './pages/CityManagementPage';
import ResellerCityRecommendationsPage from './pages/ResellerCityRecommendationsPage';
import ResellerPage from './pages/ResellerPage';
import ResellerLoginPage from './pages/ResellerLoginPage';
import ResellerInitialPasswordPage from './pages/ResellerInitialPasswordPage';
import AdminSaasSettlementsPage from './pages/AdminSaasSettlementsPage';
import AdminSaasFinanceOverviewPage from './pages/AdminSaasFinanceOverviewPage';
import AdminSaasRevenuePolicyPage from './pages/AdminSaasRevenuePolicyPage';
import AdminFinanceChecksPage from './pages/AdminFinanceChecksPage';
import AdminFinanceExceptionsPage from './pages/AdminFinanceExceptionsPage';
import AdminResellerOperationsPage from './pages/AdminResellerOperationsPage';
import AdminCityResellerRecommendationsPage from './pages/AdminCityResellerRecommendationsPage';
import AdminTerritoryReviewPage from './pages/AdminTerritoryReviewPage';
import { appSurface } from './services/portalLinks';

function RoleRoute({ role, children }: { role: 'consumer' | 'business' | 'reseller'; children: ReactNode }) {
  const currentRole = useAppStore((state) => state.role);
  const location = useLocation();
  const isAuthenticated = useAppStore((state) => Boolean(state.authSession));
  const target = currentRole === 'reseller' ? '/reseller' : currentRole === 'business' ? '/business' : currentRole === 'admin' ? '/admin' : '/';

  if (!isAuthenticated) return <Navigate to={`${role === 'reseller' ? '/reseller/login' : '/login'}?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`} replace />;
  if (currentRole !== role) return <Navigate to={target} replace />;
  return <>{children}</>;
}

function PublicDisplayRoute({ children }: { children: ReactNode }) {
  const session = useAppStore(state => state.authSession);
  return session ? <RoleRoute role="consumer">{children}</RoleRoute> : <>{children}</>;
}

function CanvasRoute({ children }: { children: ReactNode }) {
  const currentRole = useAppStore((state) => state.role);
  const location = useLocation();
  const isAuthenticated = useAppStore((state) => Boolean(state.authSession));
  if (!isAuthenticated) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`} replace />;
  if (currentRole !== 'consumer') return <Navigate to={currentRole === 'business' ? '/business' : currentRole === 'admin' ? '/admin' : '/'} replace />;
  return <>{children}</>;
}

function AdminRoute({ children }: { children: ReactNode }) {
  const currentRole = useAppStore((state) => state.role);
  const location = useLocation();
  const isAuthenticated = useAppStore((state) => Boolean(state.authSession));

  if (!isAuthenticated) return <Navigate to={`/admin/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`} replace />;
  if (currentRole !== 'admin') return <Navigate to={currentRole === 'business' ? '/business' : '/'} replace />;
  return <>{children}</>;
}

function App() {
  const role = useAppStore((state) => state.role);
  const isAuthenticated = useAppStore((state) => Boolean(state.authSession));
  const loadProjects = useAppStore((state) => state.loadProjects);
  const location = useLocation();
  const isPublicDisplay = !isAuthenticated && (/^\/(?:inspiration|materials|cases|budget|subscription)?\/?$/.test(location.pathname) || /^\/companies\/[^/]+\/?$/.test(location.pathname) || /^\/legal\/(?:user-agreement|privacy-policy|refunds)\/?$/.test(location.pathname));

  useEffect(() => {
    if (isAuthenticated && role !== 'admin' && role !== 'reseller') void loadProjects();
  }, [isAuthenticated, loadProjects, role]);

  if (appSurface === 'reseller') {
    return (
      <div className={`app reseller-app ${!isAuthenticated ? 'auth-app' : ''}`}>
        <main className="app-main">
          <Routes>
            <Route path="/reseller/login" element={isAuthenticated && role === 'reseller' ? <Navigate to="/reseller" replace /> : <ResellerLoginPage />} />
            <Route path="/reseller/initial-password" element={<RoleRoute role="reseller"><ResellerInitialPasswordPage /></RoleRoute>} />
            <Route path="/reseller" element={<RoleRoute role="reseller"><ResellerPortalLayout /></RoleRoute>}>
              <Route index element={<ResellerPage />} />
              <Route path="contracts" element={<ResellerContractsPage />} />
              <Route path="revenue" element={<ResellerRevenuePage />} />
              <Route path="exit" element={<ResellerExitPage />} />
              <Route path="city-management" element={<CityManagementPage />} />
              <Route path="city-recommendations" element={<ResellerCityRecommendationsPage />} />
              <Route path="leads" element={<SalesLeadsPage />} />
              <Route path="notifications" element={<NotificationsPage />} />
              <Route path="profile" element={<ResellerProfilePage />} />
            </Route>
            <Route path="*" element={<Navigate to={isAuthenticated && role === 'reseller' ? '/reseller' : '/reseller/login'} replace />} />
          </Routes>
        </main>
      </div>
    );
  }

  return (
    <div className={`app ${!isAuthenticated && !isPublicDisplay ? 'auth-app' : ''} ${role === 'admin' ? 'admin-app' : ''} ${(isAuthenticated && role === 'consumer') || isPublicDisplay ? 'consumer-app' : ''}`}>
      <BrandTransition authenticated={isAuthenticated} role={role} />
      {((isAuthenticated && role !== 'admin' && role !== 'reseller') || isPublicDisplay) && <Navbar />}
      <main className="app-main">
        <Routes>
          <Route path="/credits" element={<RoleRoute role="consumer"><CreditsPage /></RoleRoute>} />
          <Route path="/payment/result" element={<RoleRoute role="consumer"><PaymentResultPage /></RoleRoute>} />
          <Route path="/admin/recharge-orders" element={<AdminRoute><AdminCreditsPage view="orders" /></AdminRoute>} />
          <Route path="/admin/credits" element={<AdminRoute><Navigate to="/admin/accounts?view=credits" replace /></AdminRoute>} />
          <Route path="/admin/subscription-orders" element={<AdminRoute><AdminSubscriptionOrdersPage /></AdminRoute>} />
          <Route path="/admin/certification-payments" element={<AdminRoute><Navigate to="/admin/certifications?view=billing" replace /></AdminRoute>} />
          <Route path="/admin/saas-plans" element={<AdminRoute><AdminSaasPlansPage /></AdminRoute>} />
          <Route path="/admin/resellers" element={<AdminRoute><AdminResellersPage /></AdminRoute>} />
          <Route path="/admin/resellers/leads" element={<AdminRoute><SalesLeadsPage admin /></AdminRoute>} />
          <Route path="/admin/resellers/contracts" element={<AdminRoute><ResellerContractsPage admin /></AdminRoute>} />
          <Route path="/admin/saas-settlements" element={<AdminRoute><AdminSaasSettlementsPage /></AdminRoute>} />
          <Route path="/admin/saas-finance" element={<AdminRoute><AdminSaasFinanceOverviewPage /></AdminRoute>} />
          <Route path="/admin/saas-revenue-policy" element={<AdminRoute><AdminSaasRevenuePolicyPage /></AdminRoute>} />
          <Route path="/admin/saas-finance-checks" element={<AdminRoute><AdminFinanceChecksPage /></AdminRoute>} />
          <Route path="/admin/saas-finance-exceptions" element={<AdminRoute><AdminFinanceExceptionsPage /></AdminRoute>} />
          <Route path="/admin/resellers/operations" element={<AdminRoute><AdminResellerOperationsPage /></AdminRoute>} />
          <Route path="/admin/resellers/territory-reviews" element={<AdminRoute><AdminTerritoryReviewPage /></AdminRoute>} />
          <Route path="/admin/saas-city-recommendations" element={<AdminRoute><AdminCityResellerRecommendationsPage /></AdminRoute>} />
          <Route path="/reseller/login" element={isAuthenticated ? <Navigate to={role === 'reseller' ? '/reseller' : '/'} replace /> : <ResellerLoginPage />} />
          <Route path="/reseller/initial-password" element={<RoleRoute role="reseller"><ResellerInitialPasswordPage /></RoleRoute>} />
          <Route path="/reseller" element={<RoleRoute role="reseller"><ResellerPortalLayout /></RoleRoute>}>
            <Route index element={<ResellerPage />} />
            <Route path="contracts" element={<ResellerContractsPage />} />
            <Route path="revenue" element={<ResellerRevenuePage />} />
            <Route path="exit" element={<ResellerExitPage />} />
            <Route path="city-management" element={<CityManagementPage />} />
            <Route path="city-recommendations" element={<ResellerCityRecommendationsPage />} />
            <Route path="leads" element={<SalesLeadsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="profile" element={<ResellerProfilePage />} />
          </Route>
          <Route path="/admin/resellers/exits" element={<AdminRoute><ResellerExitPage admin /></AdminRoute>} />
          <Route path="/admin/resellers/city-proposals" element={<AdminRoute><CityManagementPage admin /></AdminRoute>} />
          <Route path="/login" element={isAuthenticated ? <Navigate to={safeLoginDestination(new URLSearchParams(location.search).get('next')) || (role === 'business' ? '/business' : role === 'admin' ? '/admin' : role === 'reseller' ? '/reseller' : '/')} replace /> : <LoginPage />} />
          <Route path="/login/demo" element={isAuthenticated ? <Navigate to={safeLoginDestination(new URLSearchParams(location.search).get('next')) || '/'} replace /> : <DemoLoginPage />} />
          <Route path="/admin/login" element={isAuthenticated ? <Navigate to={role === 'admin' ? '/admin' : role === 'business' ? '/business' : '/'} replace /> : <AdminLoginPage />} />
          <Route path="/" element={isAuthenticated ? <RoleRoute role="consumer"><LandingPage /></RoleRoute> : <LandingPage />} />
          <Route path="/inspiration" element={<PublicDisplayRoute><InspirationPage /></PublicDisplayRoute>} />
          <Route path="/ai-studio/library" element={<RoleRoute role="consumer"><Suspense fallback={<p role="status">正在读取创作记录…</p>}><StudioPreview archive /></Suspense></RoleRoute>} />
          <Route path="/ai-studio/*" element={<RoleRoute role="consumer"><Suspense fallback={<p role="status">正在打开创作台…</p>}><StudioPreview /></Suspense></RoleRoute>} />
          <Route path="/admin/ai-studio" element={<AdminRoute><AdminAiStudioPage /></AdminRoute>} />
          <Route path="/designer-plan" element={<RoleRoute role="consumer"><DesignerPlanPage /></RoleRoute>} />
          <Route path="/workspace" element={<RoleRoute role="consumer"><WorkspacePage /></RoleRoute>} />
          <Route path="/cad-workflow" element={<Navigate to="/workspace?source=cad" replace />} />
          <Route path="/canvas" element={<CanvasRoute><CanvasPage /></CanvasRoute>} />
          <Route path="/canvas/:id" element={<CanvasRoute><CanvasPage /></CanvasRoute>} />
          <Route path="/projects" element={<RoleRoute role="consumer"><ProjectsPage /></RoleRoute>} />
          <Route path="/materials" element={<PublicDisplayRoute><MaterialsPage /></PublicDisplayRoute>} />
          <Route path="/cases" element={<PublicDisplayRoute><CompanyDirectoryPage /></PublicDisplayRoute>} />
          <Route path="/cases/projects" element={<PublicDisplayRoute><CaseCatalogPage /></PublicDisplayRoute>} />
          <Route path="/companies/:companyId" element={<PublicDisplayRoute><CompanyPage /></PublicDisplayRoute>} />
          <Route path="/notifications" element={<RoleRoute role="consumer"><NotificationsPage /></RoleRoute>} />
          <Route path="/business/notifications" element={<RoleRoute role="business"><NotificationsPage /></RoleRoute>} />
          <Route path="/budget/details" element={<RoleRoute role="consumer"><BudgetDetailsPage /></RoleRoute>} />
          <Route path="/budget" element={<PublicDisplayRoute><BudgetPage /></PublicDisplayRoute>} />
          <Route path="/subscription" element={<PublicDisplayRoute><SubscriptionPage /></PublicDisplayRoute>} />
          <Route path="/legal/:document" element={<LegalDocumentPage />} />
          <Route path="/profile" element={<RoleRoute role="consumer"><ProfilePage /></RoleRoute>} />
          <Route path="/business" element={<RoleRoute role="business"><BusinessPage /></RoleRoute>} />
          <Route path="/business/styles" element={<RoleRoute role="business"><BusinessStylesPage /></RoleRoute>} />
          <Route path="/admin" element={<AdminRoute>{new URLSearchParams(location.search).has('company') || new URLSearchParams(location.search).get('view') === 'billing' ? <Navigate to={'/admin/certifications' + location.search} replace /> : <AdminDashboardPage />}</AdminRoute>} />
          <Route path="/admin/certifications" element={<AdminRoute><AdminPage /></AdminRoute>} />
          <Route path="/admin/assets" element={<AdminRoute><AdminAssetsPage /></AdminRoute>} />
          <Route path="/admin/marketplace" element={<AdminRoute><AdminMarketplacePage /></AdminRoute>} />
          <Route path="/admin/marketplace/companies/:companyId" element={<AdminRoute><AdminCompanyDetailPage /></AdminRoute>} />
          <Route path="/admin/audit" element={<AdminRoute><AdminAuditPage /></AdminRoute>} />
          <Route path="/admin/notifications" element={<AdminRoute><NotificationsPage /></AdminRoute>} />
          <Route path="/admin/accounts" element={<AdminRoute><AdminUserOperationsPage /></AdminRoute>} />
          <Route path="/admin/inspiration" element={<AdminRoute><AdminInspirationPage /></AdminRoute>} />
          <Route path="/admin/style-materials" element={<AdminRoute><AdminStyleMaterialsPage /></AdminRoute>} />
          <Route path="/admin/platform-contact" element={<AdminRoute><AdminPlatformContactPage /></AdminRoute>} />
          <Route path="/admin/budget-settings" element={<AdminRoute><AdminBudgetSettingsPage /></AdminRoute>} />
          <Route path="/inspiration/submissions" element={<RoleRoute role="consumer"><InspirationSubmissionsPage /></RoleRoute>} />
          <Route path="/inquiries" element={<RoleRoute role="consumer"><MyInquiriesPage /></RoleRoute>} />
          <Route path="/business/style-submissions" element={<RoleRoute role="business"><BusinessStyleSubmissionsPage /></RoleRoute>} />
          <Route path="*" element={<Navigate to={role === 'business' ? '/business' : role === 'admin' ? '/admin' : '/'} replace />} />
        </Routes>
      </main>
    </div>
  );
}

export default App;
