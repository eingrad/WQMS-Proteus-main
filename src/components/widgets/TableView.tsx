import { useState } from "react";
import Pagination from "./Pagination";
import { formatPollutantValue } from "../../utils/numberFormat";
import { formatDateTime } from "../../utils/dateFormat";
import { useUnits } from "../../context/UnitContext";
import { DISPLAY_PARAMETERS } from "../../data/constants";

/** One table row: the bucket time plus one value per parameter key. */
type DataRow = { t: string } & Record<string, number | string | null>;

type TableViewProps = {
  data: DataRow[];
  device: string;
  startDate?: string;
  endDate?: string;
  devices: any[];
};

/**
 * Columns follow DISPLAY_PARAMETERS (the dashboard's set), except WQI, which
 * stays right after TSS (where it has always been in this table).
 */
const COLUMNS = (() => {
  const list = DISPLAY_PARAMETERS.filter((p) => p.key !== "wqi");
  const wqi = DISPLAY_PARAMETERS.find((p) => p.key === "wqi");
  if (wqi) list.splice(list.findIndex((p) => p.key === "tss") + 1, 0, wqi);
  return list;
})();

export default function TableView({ data, device, devices }: TableViewProps) {
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(15);
  const { convert, getUnit } = useUnits();

  const filteredData = data;
  const totalItems = filteredData.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = Math.min(startIndex + itemsPerPage, totalItems);
  const currentData = filteredData.slice(startIndex, endIndex);

  const cell = (row: DataRow, key: string) => {
    const raw = row[key];
    const value = typeof raw === "number" ? raw : raw == null ? null : Number(raw);
    return formatPollutantValue(value == null ? null : convert(value, key) ?? value, key);
  };

  return (
    <>
    <style>{`
      .custom-table-scroll::-webkit-scrollbar {
        height: 8px;
        width: 8px;
      }

      .custom-table-scroll::-webkit-scrollbar-track {
        background: #EFF8FF;
        border-radius: 6px;
      }

      .custom-table-scroll::-webkit-scrollbar-thumb {
        background: #A9CDE2;
        border-radius: 6px;
      }

      .custom-table-scroll::-webkit-scrollbar-thumb:hover {
        background: #0369A1;
      }

      .custom-table-scroll {
        scrollbar-width: thin;
        scrollbar-color: #A9CDE2 #EFF8FF;
      }
    `}</style>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-page p-4 sm:p-6">
        <div className="custom-table-scroll min-h-0 flex-1 overflow-auto rounded-xl border border-line bg-white shadow-sm">
          <table className="w-full min-w-max text-sm text-ink">
            <thead className="sticky top-0 z-10 bg-sidebar text-ink">
              <tr>
                <th className="px-4 py-3 text-left font-semibold border-r border-line min-w-[180px]">
                  Time & Date
                </th>
                <th className="px-4 py-3 text-center font-semibold border-r border-line min-w-[140px]">
                  Location
                </th>
                {COLUMNS.map((p, i) => (
                  <th
                    key={p.key}
                    className={`px-4 py-3 text-center font-semibold min-w-[100px] whitespace-nowrap ${
                      i < COLUMNS.length - 1 ? "border-r border-line" : ""
                    }`}
                  >
                    <div>{p.short ?? p.label}</div>
                    <div className="text-xs font-normal text-muted">{getUnit(p.key)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {currentData.map((row, idx) => (
                <tr key={idx} className="border-b border-line bg-white even:bg-[#F8FBFD] transition-colors duration-150 hover:bg-[#EAF4FB]">
                  <td className="px-4 py-3 text-left">{formatDateTime(row.t)}</td>
                  <td className="px-4 py-3 text-center">
                    {devices.find((d) => d.id === device)?.location || "–"}
                  </td>
                  {COLUMNS.map((p) => (
                    <td key={p.key} className="px-4 py-3 text-center">
                      {cell(row, p.key)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Pagination
        currentPage={currentPage}
        totalPages={totalPages}
        itemsPerPage={itemsPerPage}
        startIndex={startIndex}
        endIndex={endIndex}
        totalItems={totalItems}
        onPageChange={setCurrentPage}
        onItemsPerPageChange={(items) => {
          setItemsPerPage(items);
          setCurrentPage(1);
        }}
      />
    </>
  );
}
