import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Copy,
  FolderPlus,
  Inbox,
  Loader2,
  Mail,
  Phone,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { deleteBooking, fetchAdminBookings, updateBookingStatus } from '../../lib/api';
import type { AdminBookingsResponse, BookingInquiry, BookingStatus } from '../../types';
import { useToast } from '../Toast';

interface AdminBookingsViewProps {
  onCountChange?: (unreadCount: number) => void;
  onCreateGalleryFromBooking?: (booking: BookingInquiry) => void;
}

type StatusFilter = 'all' | BookingStatus;

const STATUS_LABELS: Record<BookingStatus, string> = {
  new: 'New',
  replied: 'Replied',
  booked: 'Booked',
  archived: 'Archived',
};

function formatDateTime(iso: string): string {
  if (!iso) return '';
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function buildMailtoHref(booking: BookingInquiry): string {
  const fullName = [booking.firstName, booking.lastName].filter(Boolean).join(' ');
  const subject = booking.shootType
    ? `Re: ${booking.shootType} Photography Inquiry — max_with_a_camera`
    : `Re: Photography Booking Inquiry — max_with_a_camera`;
  const bodyLines = [
    `Hi ${booking.firstName || fullName},`,
    '',
    'Thanks for reaching out about a shoot!',
    booking.preferredDate ? `Regarding your preferred date (${booking.preferredDate}), ` : '',
    '',
    'Best,',
    'Maxim · max_with_a_camera',
  ];
  const params = new URLSearchParams({
    subject,
    body: bodyLines.join('\n'),
  });
  return `mailto:${encodeURIComponent(booking.email)}?${params.toString().replace(/\+/g, '%20')}`;
}

export function AdminBookingsView({ onCountChange, onCreateGalleryFromBooking }: AdminBookingsViewProps) {
  const { showToast } = useToast();

  const [data, setData] = useState<AdminBookingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadBookings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAdminBookings();
      setData(res);
      onCountChange?.(res.unreadCount);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load booking inquiries', 'error');
    } finally {
      setLoading(false);
    }
  }, [onCountChange, showToast]);

  useEffect(() => {
    void loadBookings();
  }, [loadBookings]);

  const counts = useMemo(() => {
    const list = data?.bookings || [];
    return {
      all: list.length,
      new: list.filter((b) => b.status === 'new').length,
      replied: list.filter((b) => b.status === 'replied').length,
      booked: list.filter((b) => b.status === 'booked').length,
      archived: list.filter((b) => b.status === 'archived').length,
    };
  }, [data?.bookings]);

  const filteredBookings = useMemo(() => {
    const list = data?.bookings || [];
    const q = search.trim().toLowerCase();
    return list.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (!q) return true;
      const haystack = `${b.firstName} ${b.lastName} ${b.email} ${b.phone} ${b.shootType} ${b.preferredDate} ${b.notes}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [data?.bookings, statusFilter, search]);

  const handleStatusChange = async (booking: BookingInquiry, nextStatus: BookingStatus) => {
    if (booking.status === nextStatus) return;
    setBusyId(booking.id);
    try {
      await updateBookingStatus(booking.id, nextStatus);
      setData((prev) => {
        if (!prev) return prev;
        const bookings = prev.bookings.map((b) => (b.id === booking.id ? { ...b, status: nextStatus } : b));
        const unreadCount = bookings.filter((b) => b.status === 'new').length;
        onCountChange?.(unreadCount);
        return { ...prev, bookings, unreadCount };
      });
      showToast(`Marked as ${STATUS_LABELS[nextStatus]}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update status', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      await deleteBooking(id);
      setConfirmDeleteId(null);
      setData((prev) => {
        if (!prev) return prev;
        const bookings = prev.bookings.filter((b) => b.id !== id);
        const unreadCount = bookings.filter((b) => b.status === 'new').length;
        onCountChange?.(unreadCount);
        return { ...prev, bookings, unreadCount };
      });
      showToast('Booking inquiry deleted', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete booking', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyEmail = async (email: string) => {
    try {
      await navigator.clipboard.writeText(email);
      showToast('Client email copied', 'success');
    } catch {
      showToast('Clipboard blocked by browser', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col justify-between gap-4 border-b border-[#E6E0D6] pb-5 sm:flex-row sm:items-end dark:border-[#26262A]">
        <div>
          <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">
            Email-first inquiry log · Alerts routed to{' '}
            <span className="font-mono text-[#181715] dark:text-[#F5F3EE]">
              {data?.notifyEmail || 'maxim.klinkhamer@gmail.com'}
            </span>
          </p>
          <h2 className="mt-1 font-serif text-3xl font-normal text-[#181715] dark:text-[#F5F3EE]">
            Booking Inquiries
          </h2>
        </div>

        <button
          type="button"
          onClick={() => void loadBookings()}
          disabled={loading}
          className="inline-flex h-10 items-center gap-2 self-start rounded-lg border border-[#DCD5CA] px-3.5 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] disabled:opacity-50 sm:self-auto dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Resend Configuration Note (only shown when RESEND_API_KEY is not yet configured) */}
      {data && !data.emailConfigured && (
        <div className="border border-amber-500/35 bg-amber-500/8 px-4 py-3 text-xs leading-relaxed text-[#181715] dark:text-[#F5F3EE]">
          <strong className="font-semibold">Email alerts not active yet:</strong> Inquiries are always saved here, and
          automatic email notifications to <span className="font-mono">{data.notifyEmail}</span> will activate as soon
          as you add <span className="font-mono">RESEND_API_KEY</span> to your server or Cloudflare environment secrets.
        </div>
      )}

      {/* Filter Tabs + Search */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F3EFE9] p-1 dark:bg-[#141416]">
          {(
            [
              ['all', `All (${counts.all})`],
              ['new', `New (${counts.new})`],
              ['replied', `Replied (${counts.replied})`],
              ['booked', `Booked (${counts.booked})`],
              ['archived', `Archived (${counts.archived})`],
            ] as Array<[StatusFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                statusFilter === key
                  ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                  : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6E685F] dark:text-[#9A958C]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, notes…"
            aria-label="Search booking inquiries"
            className="h-9 w-full rounded-lg border border-[#E6E0D6] bg-[#FAF8F5] pr-8 pl-8.5 text-xs text-[#181715] placeholder:text-[#6E685F]/75 focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#111113] dark:text-[#F5F3EE] dark:placeholder:text-[#9A958C]/70 dark:focus:border-[#F5F3EE]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Inquiries List */}
      {loading && !data ? (
        <div className="flex min-h-[240px] items-center justify-center border border-[#E6E0D6] text-xs text-[#6E685F] dark:border-[#26262A] dark:text-[#9A958C]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          Loading booking inquiries…
        </div>
      ) : filteredBookings.length === 0 ? (
        <div className="flex min-h-[260px] flex-col items-center justify-center border border-[#E6E0D6] p-10 text-center dark:border-[#26262A]">
          <Inbox className="h-6 w-6 text-[#6E685F] dark:text-[#9A958C]" />
          <p className="mt-3 font-serif text-2xl text-[#181715] dark:text-[#F5F3EE]">
            {counts.all === 0 ? 'No booking inquiries yet' : 'No inquiries match this filter'}
          </p>
          <p className="mt-1.5 max-w-sm text-xs text-[#6E685F] dark:text-[#9A958C]">
            {counts.all === 0
              ? 'New requests submitted on the public Bookings page will appear here and trigger an email alert.'
              : 'Try switching status tabs or clearing your search query.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredBookings.map((booking) => {
            const fullName = [booking.firstName, booking.lastName].filter(Boolean).join(' ');
            const isBusy = busyId === booking.id;
            const isConfirmingDelete = confirmDeleteId === booking.id;

            const statusAccent =
              booking.status === 'new'
                ? 'border-l-2 border-l-[#181715] dark:border-l-[#F5F3EE]'
                : booking.status === 'booked'
                  ? 'border-l-2 border-l-[#15803D] dark:border-l-[#34D399]'
                  : '';

            const emailStatusText =
              booking.emailStatus === 'sent'
                ? 'Email alert sent'
                : booking.emailStatus === 'failed'
                  ? 'Email alert failed'
                  : 'Saved to inbox';

            return (
              <article
                key={booking.id}
                className={`border border-[#E6E0D6] bg-[#FAF8F5] p-5 sm:p-6 dark:border-[#26262A] dark:bg-[#111113] ${statusAccent}`}
              >
                {/* Top Row: Name + Metadata + Status Select */}
                <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h3 className="font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                        {fullName}
                      </h3>
                      {booking.shootType && (
                        <span className="text-xs font-medium text-[#6E685F] dark:text-[#9A958C]">
                          · {booking.shootType}
                        </span>
                      )}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
                      <a
                        href={`mailto:${booking.email}`}
                        className="inline-flex items-center gap-1.5 text-[#181715] underline-offset-4 hover:underline dark:text-[#F5F3EE]"
                      >
                        <Mail className="h-3.5 w-3.5" />
                        <span>{booking.email}</span>
                      </a>
                      {booking.phone && (
                        <a
                          href={`tel:${booking.phone}`}
                          className="inline-flex items-center gap-1.5 hover:text-[#181715] dark:hover:text-[#F5F3EE]"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          <span>{booking.phone}</span>
                        </a>
                      )}
                      {booking.preferredDate && (
                        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                          <Calendar className="h-3.5 w-3.5 text-[#6E685F] dark:text-[#9A958C]" />
                          <span>Preferred: {booking.preferredDate}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    <span className="font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                      {formatDateTime(booking.createdAt)}
                    </span>
                    <span aria-hidden="true" className="text-[#DCD5CA] dark:text-[#2C2C32]">
                      ·
                    </span>
                    <span
                      className={`text-[11px] ${
                        booking.emailStatus === 'sent'
                          ? 'text-[#15803D] dark:text-[#34D399]'
                          : booking.emailStatus === 'failed'
                            ? 'text-[#9F4A54] dark:text-[#E18993]'
                            : 'text-[#6E685F] dark:text-[#9A958C]'
                      }`}
                    >
                      {emailStatusText}
                    </span>

                    <select
                      aria-label={`Status for ${fullName}`}
                      value={booking.status}
                      disabled={isBusy}
                      onChange={(e) => void handleStatusChange(booking, e.target.value as BookingStatus)}
                      className="ml-1 h-8 rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 text-xs font-medium text-[#181715] focus:border-[#181715] focus:outline-none disabled:opacity-50 dark:border-[#2C2C32] dark:bg-[#18181B] dark:text-[#F5F3EE]"
                    >
                      <option value="new">New</option>
                      <option value="replied">Replied</option>
                      <option value="booked">Booked</option>
                      <option value="archived">Archived</option>
                    </select>
                  </div>
                </div>

                {/* Project Notes */}
                <div className="mt-4 border-t border-[#E6E0D6] pt-4 text-sm leading-relaxed text-[#181715] dark:border-[#26262A] dark:text-[#F5F3EE]">
                  {booking.notes ? (
                    <p className="whitespace-pre-wrap">{booking.notes}</p>
                  ) : (
                    <p className="text-xs italic text-[#6E685F] dark:text-[#9A958C]">No additional notes provided.</p>
                  )}
                </div>

                {/* Email-First Action Bar */}
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={buildMailtoHref(booking)}
                      onClick={() => {
                        if (booking.status === 'new') {
                          void handleStatusChange(booking, 'replied');
                        }
                      }}
                      className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      <span>Reply via Email</span>
                    </a>

                    <button
                      type="button"
                      onClick={() => void handleCopyEmail(booking.email)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DCD5CA] px-3 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Email</span>
                    </button>

                    {onCreateGalleryFromBooking && (
                      <button
                        type="button"
                        onClick={() => onCreateGalleryFromBooking(booking)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DCD5CA] px-3 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                      >
                        <FolderPlus className="h-3.5 w-3.5" />
                        <span>Create Gallery</span>
                      </button>
                    )}
                  </div>

                  {!isConfirmingDelete ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmDeleteId(booking.id)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#9F4A54]/35 px-3 text-xs font-medium text-[#8A2F3A] transition-colors hover:bg-[#9F4A54] hover:text-white disabled:opacity-45 dark:text-[#E18993]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5 rounded-lg border border-[#9F4A54]/40 bg-[#9F4A54]/8 p-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteId(null)}
                        className="h-7 rounded-md px-2.5 text-xs text-[#181715] hover:bg-[#EFEAE2] disabled:opacity-45 dark:text-[#F5F3EE] dark:hover:bg-[#222226]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(booking.id)}
                        className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#9F4A54] px-3 text-xs font-semibold text-white hover:bg-[#843841] disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                        <span>Confirm Delete</span>
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
