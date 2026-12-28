import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight } from 'lucide-react';

const STRENGTHS = [
  {
    title: 'Candid & Composed Coverage',
    description:
      'Comfortable moving quietly through live indoor events, presentations, and automotive gatherings while still taking time to dial in clean, unhurried portraits.',
  },
  {
    title: 'Story-First Visual Consistency',
    description:
      'Experience shooting and curating for @utwente_ide means every gallery is edited as a cohesive set rather than disconnected snapshots.',
  },
  {
    title: 'Private Two-Stage Online Delivery',
    description:
      'Review watermarked proofs in your own dedicated gallery, favorite your picks, leave notes, and download full-resolution unwatermarked originals without third-party subscriptions or compressed file links.',
  },
  {
    title: 'Direct, Personal Communication',
    description:
      'From initial idea and scheduling to final edits, you talk directly with me over email so planning stays fast and straightforward.',
  },
] as const;

export function AboutPage() {
  return (
    <div className="mx-auto max-w-7xl px-5 py-14 sm:px-8 sm:py-20">
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-16">
        {/* Left Editorial Column */}
        <div className="lg:col-span-5">
          <h1 className="font-serif text-4xl font-normal tracking-tight text-[#181715] sm:text-5xl dark:text-[#F5F3EE]">
            About
          </h1>

          <p className="mt-5 max-w-md text-sm leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
            I&apos;m Maxim — a university student and photographer behind max_with_a_camera, based in Enschede and
            Assen in the Netherlands. I focus on automotive, event, portrait, and travel photography, aiming for clean
            framing, honest color, and natural light.
          </p>

          <p className="mt-4 max-w-md text-sm leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
            Alongside independent shoots, I work as a photographer for my study&apos;s Instagram account,{' '}
            <a
              href="https://instagram.com/utwente_ide"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-[#181715] underline underline-offset-4 transition-opacity hover:opacity-75 dark:text-[#F5F3EE]"
            >
              <span>@utwente_ide</span>
              <ArrowUpRight aria-hidden="true" className="h-3 w-3 opacity-70" />
              <span className="sr-only"> (opens in new tab)</span>
            </a>
            , covering indoor events, presentations, and portraits while shaping consistent visual stories from capture
            to edit.
          </p>

          <dl className="mt-10 space-y-4 border-t border-[#E6E0D6] pt-8 text-xs dark:border-[#26262A]">
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-[#6E685F] dark:text-[#9A958C]">Based in</dt>
              <dd className="text-right font-medium text-[#181715] dark:text-[#F5F3EE]">
                Enschede &amp; Assen, Netherlands
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-[#6E685F] dark:text-[#9A958C]">Focus</dt>
              <dd className="text-right font-medium text-[#181715] dark:text-[#F5F3EE]">
                Automotive, Events, Portraits &amp; Travel
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-[#6E685F] dark:text-[#9A958C]">Instagram</dt>
              <dd className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 font-medium text-[#181715] dark:text-[#F5F3EE]">
                <a
                  href="https://instagram.com/max_with_a_camera"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 transition-opacity hover:opacity-70"
                >
                  <span>@max_with_a_camera</span>
                  <ArrowUpRight aria-hidden="true" className="h-3 w-3 opacity-70" />
                  <span className="sr-only"> (opens in new tab)</span>
                </a>
                <a
                  href="https://instagram.com/utwente_ide"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 transition-opacity hover:opacity-70"
                >
                  <span>@utwente_ide</span>
                  <ArrowUpRight aria-hidden="true" className="h-3 w-3 opacity-70" />
                  <span className="sr-only"> (opens in new tab)</span>
                </a>
              </dd>
            </div>
          </dl>
        </div>

        {/* Right Strengths Column */}
        <section
          aria-labelledby="about-strengths-heading"
          className="border border-[#E6E0D6] bg-[#FAF8F5] p-6 sm:p-10 lg:col-span-7 dark:border-[#26262A] dark:bg-[#111113]"
        >
          <h2
            id="about-strengths-heading"
            className="font-serif text-2xl font-normal text-[#181715] sm:text-3xl dark:text-[#F5F3EE]"
          >
            What You Can Expect
          </h2>

          <ul className="mt-6 divide-y divide-[#E6E0D6] dark:divide-[#26262A]">
            {STRENGTHS.map((item) => (
              <li key={item.title} className="py-5 first:pt-2 last:pb-2">
                <p className="text-sm font-medium text-[#181715] dark:text-[#F5F3EE]">{item.title}</p>
                <p className="mt-1.5 max-w-[65ch] text-sm leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
                  {item.description}
                </p>
              </li>
            ))}
          </ul>

          <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-[#E6E0D6] pt-8 dark:border-[#26262A]">
            <Link
              to="/bookings"
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
            >
              <span>Book a Shoot</span>
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
            <Link
              to="/"
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#DCD5CA] px-4 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
            >
              <span>View Portfolio</span>
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
