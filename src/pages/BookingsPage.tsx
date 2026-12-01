import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Calendar, CheckCircle2, Instagram, Loader2, Mail, Send } from 'lucide-react';
import { submitBookingInquiry } from '../lib/api';
import { useToast } from '../components/Toast';

const SHOOT_TYPES = [
  'Portrait',
  'Automotive',
  'Event',
  'Editorial',
  'Travel',
  'Commercial',
  'Other',
] as const;

interface SubmittedSummary {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  shootType: string;
  preferredDate: string;
  notes: string;
}

export function BookingsPage() {
  const { showToast } = useToast();
  const todayIso = new Date().toISOString().slice(0, 10);

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [preferredDate, setPreferredDate] = useState('');
  const [shootType, setShootType] = useState('');
  const [notes, setNotes] = useState('');
  const [website, setWebsite] = useState(''); // Honeypot anti-spam field

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState<SubmittedSummary | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanFirst = firstName.trim();
    const cleanEmail = email.trim();
    if (!cleanFirst) {
      setError('Please enter your first name.');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    setSubmitting(true);
    try {
      await submitBookingInquiry({
        firstName: cleanFirst,
        lastName: lastName.trim(),
        email: cleanEmail,
        phone: phone.trim(),
        shootType,
        preferredDate,
        notes: notes.trim(),
        website,
      });

      setSubmitted({
        firstName: cleanFirst,
        lastName: lastName.trim(),
        email: cleanEmail,
        phone: phone.trim(),
        shootType,
        preferredDate,
        notes: notes.trim(),
      });
      showToast('Booking inquiry sent', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to send inquiry right now.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setSubmitted(null);
    setFirstName('');
    setLastName('');
    setEmail('');
    setPhone('');
    setPreferredDate('');
    setShootType('');
    setNotes('');
    setWebsite('');
    setError('');
  };

  return (
    <div className="mx-auto max-w-6xl px-5 py-14 sm:px-8 sm:py-20">
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-16">
        {/* Left Editorial Column */}
        <div className="lg:col-span-5">
          <p className="text-xs tracking-[0.14em] uppercase text-[#6E685F] dark:text-[#9A958C]">
            Inquiries &amp; Commissions
          </p>
          <h1 className="mt-3 font-serif text-4xl font-normal tracking-tight text-[#181715] sm:text-5xl dark:text-[#F5F3EE]">
            Book a Shoot
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
            Share a few details about what you have in mind — whether it&apos;s an automotive feature, portrait
            session, event coverage, or editorial commission. I&apos;ll follow up directly by email to confirm
            availability and next steps.
          </p>

          <div className="mt-10 space-y-5 border-t border-[#E6E0D6] pt-8 text-xs text-[#6E685F] dark:border-[#26262A] dark:text-[#9A958C]">
            <div className="flex items-start gap-3">
              <Mail className="mt-0.5 h-4 w-4 shrink-0 text-[#181715] dark:text-[#F5F3EE]" />
              <div>
                <p className="font-medium text-[#181715] dark:text-[#F5F3EE]">Email-first communication</p>
                <p className="mt-1 leading-relaxed">
                  All scheduling, quotes, and shoot planning happen directly over email so everything stays in one
                  thread.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-[#181715] dark:text-[#F5F3EE]" />
              <div>
                <p className="font-medium text-[#181715] dark:text-[#F5F3EE]">Flexible dates welcome</p>
                <p className="mt-1 leading-relaxed">
                  Not sure on the exact date yet? Leave the preferred date empty and mention a general timeframe in
                  your notes.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Instagram className="mt-0.5 h-4 w-4 shrink-0 text-[#181715] dark:text-[#F5F3EE]" />
              <div>
                <p className="font-medium text-[#181715] dark:text-[#F5F3EE]">Recent work</p>
                <p className="mt-1 leading-relaxed">
                  Follow{' '}
                  <a
                    href="https://instagram.com/max_with_a_camera"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#181715] underline underline-offset-4 hover:opacity-75 dark:text-[#F5F3EE]"
                  >
                    @max_with_a_camera
                  </a>{' '}
                  or browse the{' '}
                  <Link
                    to="/"
                    className="text-[#181715] underline underline-offset-4 hover:opacity-75 dark:text-[#F5F3EE]"
                  >
                    portfolio
                  </Link>
                  .
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Form / Confirmation Column */}
        <div className="lg:col-span-7">
          {submitted ? (
            <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-8 sm:p-10 dark:border-[#26262A] dark:bg-[#111113]">
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#15803D]/30 bg-[#15803D]/10 text-[#15803D] dark:border-[#34D399]/30 dark:bg-[#34D399]/10 dark:text-[#34D399]">
                <CheckCircle2 className="h-5 w-5" />
              </div>

              <h2 className="mt-5 font-serif text-3xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                Inquiry received, {submitted.firstName}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
                Thank you for reaching out. Your booking request has been saved and I&apos;ll reply directly to{' '}
                <span className="font-medium text-[#181715] dark:text-[#F5F3EE]">{submitted.email}</span> shortly.
              </p>

              <dl className="mt-7 divide-y divide-[#E6E0D6] border-y border-[#E6E0D6] text-xs dark:divide-[#26262A] dark:border-[#26262A]">
                <div className="flex justify-between gap-4 py-3">
                  <dt className="text-[#6E685F] dark:text-[#9A958C]">Name</dt>
                  <dd className="text-right font-medium text-[#181715] dark:text-[#F5F3EE]">
                    {[submitted.firstName, submitted.lastName].filter(Boolean).join(' ')}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 py-3">
                  <dt className="text-[#6E685F] dark:text-[#9A958C]">Email</dt>
                  <dd className="text-right font-medium text-[#181715] dark:text-[#F5F3EE]">{submitted.email}</dd>
                </div>
                {submitted.phone && (
                  <div className="flex justify-between gap-4 py-3">
                    <dt className="text-[#6E685F] dark:text-[#9A958C]">Phone</dt>
                    <dd className="text-right font-medium text-[#181715] dark:text-[#F5F3EE]">{submitted.phone}</dd>
                  </div>
                )}
                {submitted.shootType && (
                  <div className="flex justify-between gap-4 py-3">
                    <dt className="text-[#6E685F] dark:text-[#9A958C]">Shoot Type</dt>
                    <dd className="text-right font-medium text-[#181715] dark:text-[#F5F3EE]">{submitted.shootType}</dd>
                  </div>
                )}
                {submitted.preferredDate && (
                  <div className="flex justify-between gap-4 py-3">
                    <dt className="text-[#6E685F] dark:text-[#9A958C]">Preferred Date</dt>
                    <dd className="text-right font-mono tabular-nums font-medium text-[#181715] dark:text-[#F5F3EE]">
                      {submitted.preferredDate}
                    </dd>
                  </div>
                )}
                {submitted.notes && (
                  <div className="py-3">
                    <dt className="text-[#6E685F] dark:text-[#9A958C]">Project Notes</dt>
                    <dd className="mt-1.5 whitespace-pre-wrap leading-relaxed text-[#181715] dark:text-[#F5F3EE]">
                      {submitted.notes}
                    </dd>
                  </div>
                )}
              </dl>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  to="/"
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back to Portfolio</span>
                </Link>
                <button
                  type="button"
                  onClick={resetForm}
                  className="inline-flex h-10 items-center rounded-lg border border-[#DCD5CA] px-4 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                >
                  Send Another Inquiry
                </button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="border border-[#E6E0D6] bg-[#FAF8F5] p-6 sm:p-9 dark:border-[#26262A] dark:bg-[#111113]"
            >
              {/* Hidden honeypot input for basic bot filtering */}
              <div className="sr-only" aria-hidden="true">
                <label htmlFor="booking-website">Website</label>
                <input
                  id="booking-website"
                  name="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="booking-first-name"
                    className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
                  >
                    First Name <span className="text-[#9F4A54] dark:text-[#E18993]">*</span>
                  </label>
                  <input
                    id="booking-first-name"
                    type="text"
                    required
                    maxLength={80}
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="e.g. Alex"
                    className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3.5 text-sm text-[#181715] placeholder:text-[#6E685F]/65 focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE] dark:placeholder:text-[#9A958C]/60 dark:focus:border-[#F5F3EE]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="booking-last-name"
                    className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
                  >
                    Last Name <span className="font-normal text-[#6E685F] dark:text-[#9A958C]">(optional)</span>
                  </label>
                  <input
                    id="booking-last-name"
                    type="text"
                    maxLength={80}
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder="e.g. Morgan"
                    className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3.5 text-sm text-[#181715] placeholder:text-[#6E685F]/65 focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE] dark:placeholder:text-[#9A958C]/60 dark:focus:border-[#F5F3EE]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="booking-email"
                    className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
                  >
                    Email Address <span className="text-[#9F4A54] dark:text-[#E18993]">*</span>
                  </label>
                  <input
                    id="booking-email"
                    type="email"
                    required
                    maxLength={160}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3.5 text-sm text-[#181715] placeholder:text-[#6E685F]/65 focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE] dark:placeholder:text-[#9A958C]/60 dark:focus:border-[#F5F3EE]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="booking-phone"
                    className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
                  >
                    Phone Number <span className="font-normal text-[#6E685F] dark:text-[#9A958C]">(optional)</span>
                  </label>
                  <input
                    id="booking-phone"
                    type="tel"
                    maxLength={40}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+31 6 1234 5678"
                    className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3.5 text-sm text-[#181715] placeholder:text-[#6E685F]/65 focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE] dark:placeholder:text-[#9A958C]/60 dark:focus:border-[#F5F3EE]"
                  />
                </div>
              </div>

              {/* Shoot Type Quick Selector */}
              <div className="mt-6">
                <p className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                  Shoot Type <span className="font-normal text-[#6E685F] dark:text-[#9A958C]">(optional)</span>
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {SHOOT_TYPES.map((option) => {
                    const selected = shootType === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setShootType(selected ? '' : option)}
                        aria-pressed={selected}
                        className={`h-9 rounded-md border px-3.5 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                            : 'border-[#DCD5CA] bg-transparent text-[#6E685F] hover:border-[#181715]/50 hover:text-[#181715] dark:border-[#2C2C32] dark:text-[#9A958C] dark:hover:border-[#F5F3EE]/50 dark:hover:text-[#F5F3EE]'
                        }`}
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Preferred Date */}
              <div className="mt-6 max-w-xs">
                <label
                  htmlFor="booking-date"
                  className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
                >
                  Preferred Date <span className="font-normal text-[#6E685F] dark:text-[#9A958C]">(optional)</span>
                </label>
                <input
                  id="booking-date"
                  type="date"
                  min={todayIso}
                  value={preferredDate}
                  onChange={(e) => setPreferredDate(e.target.value)}
                  className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3.5 font-mono text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
                />
              </div>

              {/* Notes / Project Details */}
              <div className="mt-6">
                <label
                  htmlFor="booking-notes"
                  className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
                >
                  About the Shoot / Notes
                </label>
                <p className="mt-0.5 text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                  Tell me about the location, subject, mood, expected deliverables, or any questions you have.
                </p>
                <textarea
                  id="booking-notes"
                  rows={6}
                  maxLength={4000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Share details about what the booking is for, preferred location, timing, or references…"
                  className="mt-2 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] p-3.5 text-sm leading-relaxed text-[#181715] placeholder:text-[#6E685F]/65 focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE] dark:placeholder:text-[#9A958C]/60 dark:focus:border-[#F5F3EE]"
                />
              </div>

              {error && <p className="mt-4 text-xs text-[#9F4A54] dark:text-[#E18993]">{error}</p>}

              <div className="mt-7 flex flex-col justify-between gap-3 border-t border-[#E6E0D6] pt-6 sm:flex-row sm:items-center dark:border-[#26262A]">
                <p className="text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                  Fields marked with <span className="text-[#9F4A54] dark:text-[#E18993]">*</span> are required.
                </p>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-[#181715] px-6 text-xs font-semibold tracking-wide text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  <span>{submitting ? 'Sending Inquiry…' : 'Send Booking Inquiry'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
