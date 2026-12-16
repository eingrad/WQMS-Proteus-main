import { useEffect } from "react";
import { useLocation } from "react-router-dom";

/** Map each route path to a human-readable page title */
const ROUTE_TITLES: Record<string, string> = {
  "/login": "Login",
  "/dashboard": "Dashboard",
  "/analytics": "Analytics",
  "/overview": "Overview",
  "/reports": "Reports",
  "/alert-thresholds": "Alert Thresholds",
  "/alert-history": "Alert History",
  "/parameters": "Parameters",
  "/settings": "Settings",
  "/telegram-setup": "Telegram Setup",
  "/calibration": "Calibration",
  "/data-api-keys": "API Keys",
  "/my-api-key": "My API Key",
};

const APP_NAME = "Proteus";

/**
 * Listens to route changes and updates the browser tab title.
 * Renders nothing — just a side-effect component.
 */
export default function DynamicTitle() {
  const { pathname } = useLocation();

  useEffect(() => {
    const pageTitle = ROUTE_TITLES[pathname];

    document.title = pageTitle
      ? `${pageTitle} - ${APP_NAME}`
      : APP_NAME;
  }, [pathname]);

  return null;
}
