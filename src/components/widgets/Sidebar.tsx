import type { JSX } from "react";
import { useEffect, useState, useMemo } from "react";
import { canAccess } from "../../utils/roles";
import { getMyApiKey, rememberedHasApiKey } from "../../services/my-api-key.service";
import logo from "../../assets/iskandar-puteri-logo.png";
import {
  CircleGauge,
  MapPin,
  ClipboardList,
  X,
  Settings,
  MessageCircleQuestionMark,
  Bell,
  History,
  BarChart3,
  SlidersHorizontal,
  KeyRound,
  KeySquare,
  BookOpen,
  ChevronDown,
  ExternalLink,
} from "lucide-react";

interface MenuLink {
  label: string;
  href: string;
  icon: JSX.Element;
  /** Opens in a new tab: for a page outside the app, such as the API guide. */
  newTab?: boolean;
}

interface MenuItem extends MenuLink {
  /**
   * The section it is in, other than the main menu. The section's title
   * shows above its first item that the user can see.
   */
  section?: "SYSTEM";
  /** Shown only to accounts that were given a data API key. */
  onlyWithApiKey?: boolean;
  /** Links listed under this item, which then shows and hides them. */
  children?: MenuLink[];
}

export default function Sidebar({
  active = "Dashboard",
  isOpen: isOpenProp,
  onToggle,
}: {
  active?: string;
  isOpen?: boolean;
  onToggle?: (open: boolean) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = isOpenProp !== undefined ? isOpenProp : internalOpen;
  const setIsOpen = onToggle || setInternalOpen;
  /** The label of the item whose links are showing, such as "Help". */
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  /** The account was given a data API key, so sees My API Key. */
  const [hasApiKey, setHasApiKey] = useState(rememberedHasApiKey);

  useEffect(() => {
    let cancelled = false;
    getMyApiKey()
      .then((key) => {
        if (!cancelled) setHasApiKey(key !== null);
      })
      // Unreachable server: keep what this tab last knew.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * Menu items. Each shows only to roles that may open its page (see
   * utils/roles.ts): a plain user sees just Overview and Dashboard, API Keys
   * shows to "admin" only, and Help (no page of its own) shows to the same
   * roles as Settings. My API Key shows to any account given a key.
   */
  const menuItems: MenuItem[] = useMemo(
    () => [
      // ── MAIN MENU ──
      {
        label: "Overview",
        href: "/overview",
        icon: <MapPin className="w-5 h-5" />,
      },
      {
        label: "Dashboard",
        href: "/dashboard",
        icon: <CircleGauge className="w-5 h-5" />,
      },
      {
        label: "Analytics",
        href: "/analytics",
        icon: <BarChart3 className="w-5 h-5" />,
      },
      {
        label: "Report",
        href: "/reports",
        icon: <ClipboardList className="w-5 h-5" />,
      },
      /*{
        label: "Data Validation",
        href: "/data-validation",
        icon: <Flag className="w-5 h-5" />,
      },
      {
        label: "Data Approval",
        href: "/data-approval",
        icon: <CheckCircle className="w-5 h-5" />,
      },*/
      {
        label: "Alert Thresholds",
        href: "/alert-thresholds",
        icon: <Bell className="w-5 h-5" />,
      },
      {
        label: "Alert History",
        href: "/alert-history",
        icon: <History className="w-5 h-5" />,
      },
      /*{
        label: "Knowledge Center",
        href: "/parameters",
        icon: <BookOpen className="w-5 h-5" />,
      },
      {
        label: "Maintenance",
        href: "/maintenance",
        icon: <Wrench className="w-5 h-5" />,
      },*/
      {
        label: "Calibration",
        href: "/calibration",
        icon: <SlidersHorizontal className="w-5 h-5" />,
      },

      // ── SYSTEM ──
      {
        label: "Settings",
        href: "/settings",
        icon: <Settings className="w-5 h-5" />,
        section: "SYSTEM",
      },
      {
        label: "API Keys",
        href: "/data-api-keys",
        icon: <KeyRound className="w-5 h-5" />,
        section: "SYSTEM",
      },
      {
        label: "My API Key",
        href: "/my-api-key",
        icon: <KeySquare className="w-5 h-5" />,
        section: "SYSTEM",
        onlyWithApiKey: true,
      },
      {
        label: "Help",
        href: "#help",
        icon: <MessageCircleQuestionMark className="w-5 h-5" />,
        section: "SYSTEM",
        children: [
          {
            // The data API's guide for third parties: a static page
            // (public/data-api-guide.html) that needs no sign-in.
            label: "API guide",
            href: "/data-api-guide.html",
            icon: <BookOpen className="w-5 h-5" />,
            newTab: true,
          },
        ],
      },
    ],
    [],
  );

  /** Items visible to the current user */
  const visibleItems = useMemo(
    () =>
      menuItems.filter(
        (item) => canAccess(item.href) && (!item.onlyWithApiKey || hasApiKey),
      ),
    [menuItems, hasApiKey],
  );

  const Item = ({ label, href, icon, newTab }: MenuLink) => (
    <a
      href={href}
      {...(newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm transition ${
        active === label
            ? "bg-brand text-white shadow-sm"
            : "hover:bg-brand-light text-ink"
      }`}
      onClick={() => setIsOpen(false)}
    >
      {icon}
      {label}
      {newTab && (
        <>
          <ExternalLink className="ml-auto w-3.5 h-3.5 text-muted" aria-hidden="true" />
          <span className="sr-only">(opens in a new tab)</span>
        </>
      )}
    </a>
  );

  return (
    <>
      {/* Overlay backdrop when sidebar is open on mobile */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-[1040] xl:hidden"
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Sidebar Drawer */}
      <aside
        className={`space-y-2 bg-sidebar p-4 border-line border-r text-ink
          w-[16rem] max-w-[16rem] min-h-screen z-[1050]
          transform xl:translate-x-0 transition-transform duration-300 ease-in-out
          fixed xl:relative top-0 left-0
          ${isOpen ? "translate-x-0" : "-translate-x-full xl:translate-x-0"}
        `}
      >
        {/* Close button - visible on mobile only */}
        <div className="flex justify-end xl:hidden">
          <button
            onClick={() => setIsOpen(false)}
            className="bg-[#0369A1] hover:bg-[#075985] p-2 rounded-full text-white shadow-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Logo */}
        <div className="flex items-center px-3 pb-5 pt-2">
          <a
            href="/overview"
            className="block w-full transition-all duration-300 hover:scale-105 active:scale-95 group rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-sky-700"
            onClick={() => setIsOpen(false)}
          >
            <img
              src={logo}
              alt="Majlis Bandaraya Iskandar Puteri"
              className="block h-auto w-[190px] max-w-full object-contain"
            />
          </a>
        </div>

        {/* Menu Title */}
        <div className="px-2 pb-2 text-xs font-semibold tracking-wider text-[#0369A1]">MAIN MENU</div>

        {/* Navigation Items — filtered by role */}
        <nav className="space-y-2">
          {visibleItems.map((item, index) => (
            <div key={item.label}>
              {item.section && item.section !== visibleItems[index - 1]?.section && (
                <div className="px-2 pt-4 pb-2 text-xs font-semibold tracking-wider text-[#0369A1]">
                  {item.section}
                </div>
              )}
              {item.children ? (
                <>
                  <button
                    type="button"
                    aria-expanded={openGroup === item.label}
                    aria-controls={`menu-group-${item.href.slice(1)}`}
                    onClick={() =>
                      setOpenGroup((open) => (open === item.label ? null : item.label))
                    }
                    className="flex w-full items-center gap-3 px-4 py-3 rounded-xl text-sm transition hover:bg-brand-light text-ink"
                  >
                    {item.icon}
                    {item.label}
                    <ChevronDown
                      className={`ml-auto w-4 h-4 text-muted transition-transform ${
                        openGroup === item.label ? "rotate-180" : ""
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                  {openGroup === item.label && (
                    <div id={`menu-group-${item.href.slice(1)}`} className="mt-1 space-y-1 pl-4">
                      {item.children.map((child) => (
                        <Item key={child.label} {...child} />
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <Item label={item.label} href={item.href} icon={item.icon} newTab={item.newTab} />
              )}
            </div>
          ))}
        </nav>
      </aside>
    </>
  );
}
