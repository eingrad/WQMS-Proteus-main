import type { JSX } from "react";
import { useState, useMemo } from "react";
import { canAccess } from "../../utils/roles";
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
} from "lucide-react";

interface MenuItem {
  label: string;
  href: string;
  icon: JSX.Element;
  /** Optional section divider rendered before this item */
  sectionTitle?: string;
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

  /**
   * Menu items. Each shows only to roles that may open its page (see
   * utils/roles.ts): a plain user sees just Overview and Dashboard, and Help
   * (no page of its own) shows to the same roles as Settings.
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
        sectionTitle: "SYSTEM",
      },
      {
        label: "Help",
        href: "#",
        icon: <MessageCircleQuestionMark className="w-5 h-5" />,
      },
    ],
    [],
  );

  /** Items visible to the current user */
  const visibleItems = useMemo(
    () => menuItems.filter((item) => canAccess(item.href)),
    [menuItems],
  );

  const Item = ({
    label,
    href,
    icon,
  }: {
    label: string;
    href: string;
    icon?: JSX.Element;
  }) => (
    <a
      href={href}
      className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm transition ${
        active === label
            ? "bg-brand text-white shadow-sm"
            : "hover:bg-brand-light text-ink"
      }`}
      onClick={() => setIsOpen(false)}
    >
      {icon}
      {label}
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
          {visibleItems.map((item) => (
            <div key={item.label}>
              {item.sectionTitle && (
                <div className="px-2 pt-4 pb-2 text-xs font-semibold tracking-wider text-[#0369A1]">
                  {item.sectionTitle}
                </div>
              )}
              <Item label={item.label} href={item.href} icon={item.icon} />
            </div>
          ))}
        </nav>
      </aside>
    </>
  );
}
