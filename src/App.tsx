import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import DynamicTitle from "./components/common/DynamicTitle";
import { type ReactElement } from "react";
import { UnitProvider } from "./context/UnitContext";
import { isAuthenticated } from "./services/auth.service";
import { canAccess } from "./utils/roles";
import ErrorBoundary from "./components/common/ErrorBoundary";
import Login from "./pages/auth/login";
import DashboardPage from "./pages/main/dashboard";
import OverviewPage from "./pages/overview/newmap";
import ReportsPage from "./pages/report/ReportsPage";
import SettingsPage from "./pages/settings/SettingPage";
import TelegramSetupGuide from "./pages/settings/TelegramSetupGuide";
import DataValidationPage from "./pages/validation/DataValidationPage";
import DataValidationApprovalPage from "./pages/validation/DataValidationApprovalPage";
import ThresholdManagementPage from "./pages/alerts/ThresholdManagementPage";
import AlertHistoryPage from "./pages/alerts/AlertHistoryPage";
import AnalyticsPage from "./pages/analytics/AnalyticsPage";
import ParameterInfoPage from "./pages/parameters/ParameterInfoPage";
import MaintenancePage from "./pages/maintenance/MaintenancePage";
import CalibrationPage from "./pages/calibration/CalibrationPage";
import ApiKeysPage from "./pages/api-keys/ApiKeysPage";
import MyApiKeyPage from "./pages/api-keys/MyApiKeyPage";

/** Signed-in pages. Who may open each one is set in utils/roles.ts. */
const PAGES: [path: string, page: ReactElement][] = [
  ["/dashboard", <DashboardPage />],
  ["/overview", <OverviewPage />],
  ["/analytics", <AnalyticsPage />],
  ["/reports", <ReportsPage />],
  ["/data-validation", <DataValidationPage />],
  ["/data-approval", <DataValidationApprovalPage />],
  ["/alert-thresholds", <ThresholdManagementPage />],
  ["/alert-history", <AlertHistoryPage />],
  ["/parameters", <ParameterInfoPage />],
  ["/settings", <SettingsPage />],
  ["/telegram-setup", <TelegramSetupGuide />],
  ["/maintenance", <MaintenancePage />],
  ["/calibration", <CalibrationPage />],
  ["/data-api-keys", <ApiKeysPage />],
  ["/my-api-key", <MyApiKeyPage />],
];

/**
 * Sends signed-out visitors to /login, and users whose role may not open
 * `path` to /dashboard, which every role may open.
 */
function RoleRoute({ path, element }: { path: string; element: ReactElement }) {
  if (!isAuthenticated()) return <Navigate to="/login" replace />;
  if (!canAccess(path)) return <Navigate to="/dashboard" replace />;
  return element;
}

export default function App() {
  return (
    <ErrorBoundary>
      <UnitProvider>
        <BrowserRouter>
          <DynamicTitle />
          <Routes>
            <Route path="/login" element={<Login />} />
            {PAGES.map(([path, page]) => (
              <Route key={path} path={path} element={<RoleRoute path={path} element={page} />} />
            ))}
            <Route path="*" element={<Navigate to="/login" replace />} />
          </Routes>
        </BrowserRouter>
      </UnitProvider>
    </ErrorBoundary>
  );
}
