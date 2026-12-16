import { useState, useEffect, useRef } from "react";
import {
  Waves,
  Activity,
  MapPin,
  TrendingUp,
} from "lucide-react";

// Components
import Sidebar from "../../components/widgets/Sidebar.tsx";
import Topbar from "../../components/widgets/Topbar.tsx";
import Card from "../../components/widgets/Card.tsx";
import LineSensorChart from "../../components/charts/LineSensorChart.tsx";
import DateRangePicker from "../../components/widgets/DateRangePicker.tsx";
import RealTimeParameters from "../../components/widgets/RealTimeParameters.tsx";
import StationMap from "../../components/widgets/StationMap.tsx";
import WqiGauge from "../../components/widgets/WqiGauge.tsx";
import {
  OfflineBanner,
  OfflineSwitch,
} from "../../components/widgets/OfflineSwitch.tsx";

// Services
import { getDevices } from "../../services/device.service";
import { getTimeSeriesData } from "../../services/telemetry.service";
import { getDeviceStatus } from "../../services/deviceStatus.service";
import {
  getOfflineState,
  type OfflineState,
} from "../../services/deviceOffline.service";
import { getUserRole } from "../../utils/roles";
import { malaysiaDayStart, malaysiaDayEnd } from "../../utils/dateFormat";

// Constants
import { DISPLAY_PARAMETERS } from "../../data/constants";
import { useUnits } from "../../context/UnitContext";
import TableView from "../../components/widgets/TableView.tsx";
import EmptyState from "../../components/common/EmptyState.tsx";

const ALL_PARAM_KEYS = DISPLAY_PARAMETERS.map((p) => p.key).join(",");

/** How often the page checks whether the station is sending data. */
const STATUS_POLL_MS = 30000;

/**
 * Whether a station is sending data, as the signed-in user may see it.
 * isActive is null when the check failed: the widgets then show as usual.
 */
interface StationStatus {
  deviceId: string;
  isActive: boolean | null;
  latestTimestamp: string | null;
}

/** A card's placeholder until the station's first status check answers. */
function CheckingStation() {
  return (
    <div
      role="status"
      className="flex h-full min-h-[180px] items-center justify-center gap-3 text-brand"
    >
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-brand/20 border-t-brand" />
      <span className="text-sm font-medium">Loading...</span>
    </div>
  );
}

export default function DashboardPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { getUnit } = useUnits();

  // Devices from backend
  const [devices, setDevices] = useState<any[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(true);

  const [device, setDevice] = useState("");
  // Default chart: pH (not WQI, which is unavailable while TSS isn't measured)
  const [params, setParams] = useState<string[]>(["ph"]);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [average, setAverage] = useState<
    "raw" | "1m" | "30m" | "1h" | "8h" | "8h_ma" | "24h" | "24h_ma"
  >("raw");
  const [view, setView] = useState<"graph" | "table">("graph");

  // Chart data from backend
  const [chartData, setChartData] = useState<any[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState("");

  // Table data
  const [tableData, setTableData] = useState<any[]>([]);
  const [tableLoading, setTableLoading] = useState(false);
  const [hasRecentTableData, setHasRecentTableData] = useState(true);
  const [deviceLastSeen, setDeviceLastSeen] = useState<string | null>(null);

  // Whether the selected station is sending data. The backend answers per
  // role: a station the admin shows as offline is inactive for everyone else.
  const [stationStatus, setStationStatus] = useState<StationStatus | null>(null);

  // "Show as offline": the admin role only (the backend refuses the rest)
  const [isAdmin] = useState(() => getUserRole() === "admin");
  const [offlineState, setOfflineState] = useState<OfflineState | null>(null);
  // Bumped by each switch, so a check that was already under way can't put
  // back the state from before it
  const offlineSwitches = useRef(0);
  const [notice, setNotice] = useState<string | null>(null);

  // Fetch devices from backend
  useEffect(() => {
    const fetchDevices = async () => {
      try {
        setDevicesLoading(true);
        const data = await getDevices({ status: "active" });
        setDevices(data.devices);

        if (data.devices.length > 0) {
          setDevice(data.devices[0].id);
        }
      } catch (error: any) {
        console.error("Failed to fetch devices:", error);
        setChartError("Failed to load devices");
      } finally {
        setDevicesLoading(false);
      }
    };

    fetchDevices();
  }, []);

  // Fetch chart data from backend
  useEffect(() => {
    if (!device) return;

    const fetchChartData = async () => {
      try {
        setChartLoading(true);
        setChartError("");

        const now = new Date();
        const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);

        const data = await getTimeSeriesData({
          deviceId: device,
          startDate: oneHourAgo.toISOString(),
          endDate: now.toISOString(),
          interval: "1m",
          parameters: params.join(","),
        });

        // Backend returns { bucket, ph_avg, do_avg, nh3n_avg, ... }
        // Chart expects { t, ph, do, nh3n, ... }
        const transformed = data.timeSeries.map((item: any) => {
          const result: any = { t: new Date(item.bucket).getTime() };

          params.forEach((param) => {
            const avgKey = `${param}_avg`;
            if (item[avgKey] !== null && item[avgKey] !== undefined) {
              result[param] = parseFloat(item[avgKey]);
            }
          });

          return result;
        });

        // Backend returns DESC (newest first); chart needs ASC
        setChartData(transformed.reverse());
      } catch (error: any) {
        console.error("Failed to fetch chart data:", error);
        setChartError("Failed to load chart data");
        setChartData([]);
      } finally {
        setChartLoading(false);
      }
    };

    fetchChartData();

    const interval = setInterval(fetchChartData, 60000);
    return () => clearInterval(interval);
  }, [device, params]);

  // Check the station's status (and, for the admin, its offline switch)
  useEffect(() => {
    if (!device) return;
    let cancelled = false;

    const check = async () => {
      const switches = offlineSwitches.current;
      const [liveStatus, switchResult] = await Promise.allSettled([
        getDeviceStatus(device),
        isAdmin ? getOfflineState(device) : Promise.resolve(null),
      ]);
      if (cancelled) return;
      if (liveStatus.status === "fulfilled") {
        setStationStatus({
          deviceId: device,
          isActive: liveStatus.value.isActive,
          latestTimestamp: liveStatus.value.latestTimestamp ?? null,
        });
      } else {
        // Unknown: keep what this station last answered, if anything
        setStationStatus((previous) =>
          previous?.deviceId === device
            ? previous
            : { deviceId: device, isActive: null, latestTimestamp: null },
        );
      }
      if (
        switchResult.status === "fulfilled" &&
        switchResult.value &&
        switches === offlineSwitches.current
      ) {
        setOfflineState(switchResult.value);
      }
    };

    check();
    const interval = setInterval(check, STATUS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [device, isAdmin]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Fetch table data
  useEffect(() => {
    if (!device || view !== "table") return;

    const fetchTableData = async () => {
      try {
        setTableLoading(true);

        let startTime: Date;
        let endTime: Date;
        const now = new Date();

        if (startDate && endDate) {
          startTime = malaysiaDayStart(startDate);
          const selectedEndTime = malaysiaDayEnd(endDate);
          endTime = selectedEndTime > now ? now : selectedEndTime;
        } else {
          endTime = now;

          switch (average) {
            case "raw":
              startTime = new Date(now.getTime() - 24 * 60 * 60 * 1000);
              break;
            case "30m":
            case "1h":
              startTime = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
              break;
            case "8h":
            case "8h_ma":
              startTime = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
              break;
            case "24h":
            case "24h_ma":
              startTime = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
              break;
            default:
              startTime = new Date(now.getTime() - 24 * 60 * 60 * 1000);
          }
        }

        const data = await getTimeSeriesData({
          deviceId: device,
          startDate: startTime.toISOString(),
          endDate: endTime.toISOString(),
          interval: average === "raw" ? "1m" : average,
          parameters: ALL_PARAM_KEYS,
        });

        // One column per parameter: { t, ph, do, ..., CDOMtemperature }
        const transformed = data.timeSeries.map((item: any) => ({
          t: item.bucket,
          ...Object.fromEntries(
            DISPLAY_PARAMETERS.map((p) => [p.key, item[`${p.key}_avg`] ?? null]),
          ),
        }));

        setTableData(transformed);

        const selectedEndDate = endDate
          ? malaysiaDayEnd(endDate)
          : null;
        const viewingHistoricalData = selectedEndDate
          ? selectedEndDate < now
          : false;

        if (viewingHistoricalData) {
          setHasRecentTableData(true);
        } else {
          try {
            const status = await getDeviceStatus(device);
            setHasRecentTableData(status.isActive);
            setDeviceLastSeen(status.latestTimestamp || null);
          } catch {
            setHasRecentTableData(true);
            setDeviceLastSeen(null);
          }
        }
      } catch (error) {
        console.error("Failed to fetch table data:", error);
        setTableData([]);
        setHasRecentTableData(false);
      } finally {
        setTableLoading(false);
      }
    };

    fetchTableData();
  }, [device, average, view, startDate, endDate]);

  const selectedParamsMeta = params.map(
    (p) => DISPLAY_PARAMETERS.find((param) => param.key === p)!,
  );
  const displayTitle =
    params.length === 1
      ? `${selectedParamsMeta[0].label} (${getUnit(selectedParamsMeta[0].key)}) | Live Data`
      : "Multiple Parameters | Live Data";

  const currentDevice = devices.find((d) => d.id === device);

  // Not sending data, as this user sees it: a real outage, or (for everyone
  // but the admin) a station the admin shows as offline. Either way the
  // widgets show the station offline, with no data. They wait for the first
  // check, so they don't show its last readings first.
  const status = stationStatus?.deviceId === device ? stationStatus : null;
  const checking = Boolean(device) && status === null;
  const offline = status?.isActive === false;
  const lastSeen = status?.latestTimestamp ?? null;
  const switchState =
    isAdmin && offlineState?.deviceId === device ? offlineState : null;

  return (
    <div className="flex min-h-screen min-w-0 overflow-x-hidden bg-page text-ink">
      <Sidebar
        active="Dashboard"
        isOpen={sidebarOpen}
        onToggle={setSidebarOpen}
      />
      <div className="flex flex-col flex-1 min-w-0">
        <Topbar
          title="Dashboard"
          view={view}
          setView={setView}
          onMenuToggle={() => setSidebarOpen(true)}
        />

        {/* Controls */}
        <div className="border-b border-line bg-white px-4 py-4 sm:px-6">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 flex-wrap">
            {/* Left Side */}
            <div className="flex flex-col sm:flex-row flex-wrap items-center gap-2">
              {/* Device Selector */}
                <div className="relative group">
                  <select
                    value={device}
                    onChange={(e) => setDevice(e.target.value)}
                    disabled={devicesLoading}
                    className="
                      w-full min-w-[220px] appearance-none
                      rounded-xl border border-line
                      bg-white px-4 py-2.5 pr-10
                      text-sm font-medium text-ink
                      shadow-sm transition-all duration-200
                      hover:border-brand/50
                      focus:border-brand
                      focus:outline-none
                      focus:ring-2 focus:ring-brand/20
                      disabled:opacity-50
                      cursor-pointer
                      sm:w-auto
                    "
                  >
                    {devicesLoading ? (
                      <option>Loading devices...</option>
                    ) : devices.length > 0 ? (
                      devices.map((d) => (
                        <option
                          value={d.id}
                          key={d.id}
                          className="bg-white text-ink"
                        >
                          {d.name}
                        </option>
                      ))
                    ) : (
                      <option>No devices found</option>
                    )}
                  </select>

                  {/* Dropdown Arrow */}
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none">
                    <svg
                      className="w-4 h-4 text-brand transition-colors"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={1.5}
                        d="M19 9l-7 7-7-7"
                      />
                    </svg>
                  </div>
                </div>


              {/* Show as offline (admin only) */}
              {switchState && (
                <OfflineSwitch
                  deviceId={device}
                  deviceName={currentDevice?.name ?? "this station"}
                  state={switchState}
                  onChange={(next, message) => {
                    offlineSwitches.current += 1;
                    setOfflineState(next);
                    setNotice(message);
                  }}
                />
              )}

              {/* Date Range Picker (Table View only) */}
              {view === "table" && (
                <DateRangePicker
                  startDate={startDate}
                  endDate={endDate}
                  onStartDateChange={setStartDate}
                  onEndDateChange={setEndDate}
                />
              )}

              {/* Interval Selector (Table View only) */}
              {view === "table" && (
                <div className="relative group">
                  <select
                    value={average}
                    onChange={(e) =>
                      setAverage(e.target.value as typeof average)
                    }
                    className="px-4 py-2.5 pr-10 rounded-lg text-sm bg-gradient-to-br from-[#ffffff] to-[#ffffff] border border-slate-200 hover:border-blue-500/40 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all duration-300 cursor-pointer appearance-none min-w-[180px] hover:shadow-lg hover:shadow-blue-500/10 focus:outline-none"
                  >
                    <option value="raw" className="bg-[#e2e8f0] text-slate-800">
                      Raw Data
                    </option>
                    <option value="30m" className="bg-[#e2e8f0] text-slate-800">
                      30 Minute Avg
                    </option>
                    <option value="1h" className="bg-[#e2e8f0] text-slate-800">
                      1 Hour Avg
                    </option>
                    <option value="8h" className="bg-[#e2e8f0] text-slate-800">
                      8 Hour Avg
                    </option>
                    <option value="8h_ma" className="bg-[#e2e8f0] text-slate-800">
                      8 Hour Moving Avg
                    </option>
                    <option value="24h" className="bg-[#e2e8f0] text-slate-800">
                      24 Hour Avg
                    </option>
                    <option value="24h_ma" className="bg-[#e2e8f0] text-slate-800">
                      24 Hour Moving Avg
                    </option>
                  </select>
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none">
                    <svg
                      className="w-4 h-4 text-brand transition-colors"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M19 9l-7 7-7-7"
                      />
                    </svg>
                  </div>
                </div>
              )}

              {view === "table" && (
                <button className="bg-blue-600 px-4 py-2 rounded-lg font-medium text-black text-sm hover:bg-blue-700 transition-colors">
                  Filter
                </button>
              )}
            </div>

            
            {/* Right Side - View Toggle */}
            <div className="ml-auto flex w-full items-center gap-1 rounded-xl border border-line bg-sidebar p-1 sm:w-auto">

              <button
                type="button"
                onClick={() => setView("graph")}
                aria-pressed={view === "graph"}
                className={`flex flex-1 items-center justify-center rounded-lg px-5 py-2.5 text-sm font-medium transition-all duration-200 sm:flex-none focus-visible:outline-2 focus-visible:outline-brand ${
                  view === "graph"
                    ? "bg-brand text-white shadow-sm"
                    : "text-muted hover:bg-white hover:text-ink"
                }`}
              >
                Widget View
              </button>

              <button
                type="button"
                onClick={() => setView("table")}
                aria-pressed={view === "table"}
                className={`flex flex-1 items-center justify-center rounded-lg px-5 py-2.5 text-sm font-medium transition-all duration-200 sm:flex-none focus-visible:outline-2 focus-visible:outline-brand ${
                  view === "table"
                    ? "bg-brand text-white shadow-sm"
                    : "text-muted hover:bg-white hover:text-ink"
                }`}
              >
                Table View
              </button>

            </div>

          </div>
        </div>

        {switchState && <OfflineBanner state={switchState} />}

        {/* Content */}
        <div
          className={`min-w-0 flex-1 bg-page ${
            view === "table"
              ? "flex flex-col overflow-hidden"
              : "p-4 sm:p-6"
          }`}
        >
          {view === "graph" ? (
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2 xl:gap-6">
              {/* Water Quality Index — hero widget */}
              <div className="xl:col-span-2">
                <Card
                  title="Water Quality Index (DOE Malaysia)"
                  variant="ocean"
                  icon={<Waves className="h-5 w-5" />}
                >
                  {checking ? (
                    <CheckingStation />
                  ) : offline ? (
                    <EmptyState
                      compact
                      title="No Data"
                      message="This station isn't sending readings right now."
                      lastDataTimestamp={lastSeen}
                    />
                  ) : (
                    <WqiGauge deviceId={device} />
                  )}
                </Card>
              </div>

              {/* Real-Time Parameters */}
              <div className="xl:col-span-1">
                <Card title="Real-Time Parameters" variant="ocean" icon={<Activity className="h-5 w-5" />}>
                  <div className="w-full h-[20rem] sm:h-[24rem] lg:h-[28rem]">
                    {checking ? (
                      <CheckingStation />
                    ) : offline ? (
                      <EmptyState
                        compact
                        title="No Live Data"
                        message="The device is offline."
                      />
                    ) : (
                      <RealTimeParameters deviceId={device} />
                    )}
                  </div>
                </Card>
              </div>

              {/* Station Location Map */}
              <div className="xl:col-span-1">
                <Card
                  title="Station Location"
                  variant="ocean"
                  icon={<MapPin className="h-5 w-5" />}
                >
                  <div className="w-full h-[20rem] sm:h-[24rem] lg:h-[28rem]">
                    <StationMap
                      stationName={currentDevice?.name || "Unknown Station"}
                      location={currentDevice?.location || "Unknown Location"}
                      latitude={
                        currentDevice?.latitude
                          ? parseFloat(currentDevice.latitude)
                          : undefined
                      }
                      longitude={
                        currentDevice?.longitude
                          ? parseFloat(currentDevice.longitude)
                          : undefined
                      }
                      status={offline ? "offline" : currentDevice?.status || "active"}
                    />
                  </div>
                </Card>
              </div>

              {/* Trend Chart */}
              <div className="xl:col-span-2">
                <Card
                  title={displayTitle}
                  variant="ocean"
                  icon={<TrendingUp className="h-5 w-5" />}
                  right={
                    <div className="relative group">
                      <select
                        value={params[0]}
                        onChange={(e) => setParams([e.target.value])}
                        className="px-4 py-2.5 pr-10 rounded-lg text-sm bg-gradient-to-br from-[#ffffff] to-[#ffffff] border border-slate-200 hover:border-blue-500/40 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all duration-300 cursor-pointer appearance-none min-w-[180px] hover:shadow-lg hover:shadow-blue-500/10 focus:outline-none"
                      >
                        {DISPLAY_PARAMETERS.map((p) => (
                          <option
                            key={p.key}
                            value={p.key}
                            className="bg-[#e2e8f0] text-slate-800"
                          >
                            {p.label}
                          </option>
                        ))}
                      </select>
                      <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none">
                        <svg
                          className="w-4 h-4 text-brand transition-colors"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={1}
                            d="M19 9l-7 7-7-7"
                          />
                        </svg>
                      </div>
                    </div>
                  }
                >
                  {offline ? (
                    <div className="h-96">
                      <EmptyState
                        compact
                        title="No Chart Data"
                        message="The device is offline."
                      />
                    </div>
                  ) : chartLoading || checking ? (
                    <div className="h-96 flex items-center justify-center">
                      <div className="text-blue-600">Loading chart data...</div>
                    </div>
                  ) : chartError ? (
                    <div className="h-96 flex items-center justify-center">
                      <div className="text-red-600">{chartError}</div>
                    </div>
                  ) : chartData.length === 0 ||
                    !chartData.some((point) => params.some((p) => point[p] != null)) ? (
                    <div className="h-96">
                      {chartData.length > 0 && params[0] === "wqi" ? (
                        <EmptyState
                          compact
                          title="WQI Unavailable"
                          message="The WQI needs pH, DO, BOD, COD, NH₃-N and TSS, plus temperature, and at least one of these isn't measured."
                        />
                      ) : chartData.length > 0 ? (
                        <EmptyState
                          compact
                          title="Not Measured"
                          message={`No ${selectedParamsMeta[0]?.label ?? "values"} readings in the last hour.`}
                        />
                      ) : (
                        <EmptyState
                          compact
                          title="No Chart Data"
                          message="The device may be offline or no data has been recorded yet."
                        />
                      )}
                    </div>
                  ) : (
                    <LineSensorChart data={chartData} params={params} />
                  )}
                </Card>
              </div>
            </div>
          ) : tableLoading ? (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-blue-600">Loading table data...</div>
            </div>
          ) : !hasRecentTableData || tableData.length === 0 ? (
            <EmptyState
              title="No Data Found"
              message="Your device may be offline"
              lastDataTimestamp={deviceLastSeen}
            />
          ) : (
            <TableView
              data={tableData}
              device={device}
              devices={devices}
              startDate={startDate}
              endDate={endDate}
            />
          )}
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className="fixed bottom-6 right-6 z-[1080] rounded-xl bg-ink px-4 py-2.5 text-sm text-white shadow-lg"
        >
          {notice}
        </div>
      )}
    </div>
  );
}
