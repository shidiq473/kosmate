import Link from "next/link";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Surface } from "@/components/ui/surface";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from "@/domain";
import {
  EXPENSE_STATUS_FILTER_LABELS,
  EXPENSE_STATUS_FILTER_OPTIONS,
} from "../constants";
import type { ExpenseMemberOption } from "../queries";
import type { ParsedExpenseListFilters } from "../schemas";

export interface ExpenseFiltersProps {
  actionPath: string;
  filters: ParsedExpenseListFilters;
  members: readonly ExpenseMemberOption[];
}

export function ExpenseFilters({
  actionPath,
  filters,
  members,
}: ExpenseFiltersProps) {
  return (
    <Surface className="p-4">
      <form
        method="GET"
        action={actionPath}
        className="space-y-3"
        aria-label="Filter daftar pengeluaran"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
          <div className="space-y-1 sm:col-span-2 lg:col-span-4">
            <Label htmlFor="expense-filter-q" className="text-xs">
              Cari Judul
            </Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                strokeWidth={1.75}
              />
              <Input
                id="expense-filter-q"
                name="q"
                type="search"
                defaultValue={filters.q}
                placeholder="Contoh: Listrik, Galon..."
                className="h-9 pl-9 text-xs"
              />
            </div>
          </div>

          <div className="space-y-1 lg:col-span-3">
            <Label htmlFor="expense-filter-category" className="text-xs">
              Kategori
            </Label>
            <Select
              id="expense-filter-category"
              name="category"
              defaultValue={filters.category}
              className="h-9 text-xs"
            >
              <option value="">Semua Kategori</option>
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {EXPENSE_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1 lg:col-span-3">
            <Label htmlFor="expense-filter-payer" className="text-xs">
              Pembayar
            </Label>
            <Select
              id="expense-filter-payer"
              name="payer"
              defaultValue={filters.payer}
              className="h-9 text-xs"
            >
              <option value="">Semua Anggota</option>
              {members.map((member) => (
                <option key={member.userId} value={member.userId}>
                  {member.fullName}
                  {member.status === "inactive" ? " (Nonaktif)" : ""}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1 lg:col-span-2">
            <Label htmlFor="expense-filter-status" className="text-xs">
              Status
            </Label>
            <Select
              id="expense-filter-status"
              name="status"
              defaultValue={filters.status}
              className="h-9 text-xs"
            >
              {EXPENSE_STATUS_FILTER_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {EXPENSE_STATUS_FILTER_LABELS[opt]}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="grid grid-cols-2 gap-3 sm:flex sm:items-end">
            <div className="space-y-1">
              <Label htmlFor="expense-filter-from" className="text-xs">
                Dari Tanggal
              </Label>
              <Input
                id="expense-filter-from"
                name="from"
                type="date"
                defaultValue={filters.from}
                className="tabular-money h-9 text-xs sm:w-40"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="expense-filter-to" className="text-xs">
                Sampai Tanggal
              </Label>
              <Input
                id="expense-filter-to"
                name="to"
                type="date"
                defaultValue={filters.to}
                className="tabular-money h-9 text-xs sm:w-40"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            {filters.hasActiveFilters ? (
              <Link
                href={actionPath}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:bg-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                Reset
              </Link>
            ) : null}
            <Button type="submit" size="sm" className="h-9 px-4">
              Terapkan Filter
            </Button>
          </div>
        </div>
      </form>
    </Surface>
  );
}
