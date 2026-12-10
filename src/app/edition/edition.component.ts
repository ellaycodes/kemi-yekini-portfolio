import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  PendingTasks,
  TransferState,
  ViewChild,
  afterNextRender,
  computed,
  inject,
  makeStateKey,
  signal,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { ContentfulService } from '../contentful.service';
import { CiteStyle, FormattedCitation, formatCitation } from './cite';
import {
  ABOUT_STATS,
  Award,
  ATLAS_GROUPS,
  PLACE_XY,
  ROUTES,
  TWINKLES,
  WIRE_ITEMS,
  FALLBACK_AWARDS,
  TALKS,
  BANDS,
  HERO_STATS,
  MOMENTS,
  NOMINATION,
  OPENALEX_AUTHOR,
  PATH,
  PROFILE_LINKS,
  PUBLICATIONS,
  QUOTES,
  RESEARCH_COLUMNS,
  ROLES,
  STORIES,
  TILES,
} from './edition.data';

interface ModalView {
  eyebrow: string;
  title: string;
  meta?: string;
  img?: string;
  imgPosition?: string;
  body: string[];
  href?: string;
  linkText?: string;
  cite?: Record<CiteStyle, FormattedCitation>;
  /** Certificate pop-up: shown whole (not cropped), with a download of the original PDF. */
  cert?: { img: string; alt: string; pdf: string; fileName: string; voteHref?: string };
}

type Open = { kind: 'pub' | 'story'; index: number } | { kind: 'award' } | null;

const H_INDEX_KEY = makeStateKey<number>('edition-h-index');
const AWARDS_KEY = makeStateKey<Award[]>('edition-awards');
const BUILT_KEY = makeStateKey<string>('edition-built-at');

/** Joins the text of a Contentful rich-text field. */
function richText(doc: any): string {
  return (doc?.content ?? [])
    .map((block: any) => (block?.content ?? []).map((n: any) => n?.value ?? '').join(''))
    .filter((t: string) => t.trim())
    .join(' ')
    .trim();
}

type SendState = 'idle' | 'sending' | 'sent' | 'error';

@Component({
  selector: 'edition',
  standalone: true,
  templateUrl: './edition.component.html',
})
export class Edition implements OnInit, OnDestroy {
  private contentful = inject(ContentfulService);
  private transferState = inject(TransferState);
  private pendingTasks = inject(PendingTasks);
  private isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly roles = ROLES;
  readonly aboutStats = ABOUT_STATS;
  readonly path = PATH;
  readonly pubs = PUBLICATIONS;
  readonly columns = RESEARCH_COLUMNS;
  readonly bands = BANDS;
  readonly lead = STORIES[0];
  readonly talks = TALKS;
  /** Atlas: every place on the map, routes with travelling light, and twinkling city lights. */
  readonly atlasGroups = ATLAS_GROUPS;
  readonly atlasPoints = Object.entries(PLACE_XY).map(([name, [x, y]]) => ({ name, x, y, home: name === 'Birmingham' }));
  readonly twinkles = TWINKLES;
  readonly routes = ROUTES.map(([from, to], i) => {
    const [x1, y1] = PLACE_XY[from];
    const [x2, y2] = PLACE_XY[to];
    const lift = Math.min(110, Math.hypot(x2 - x1, y2 - y1) * 0.3);
    const d = `M${x1} ${y1} Q${((x1 + x2) / 2).toFixed(1)} ${((y1 + y2) / 2 - lift).toFixed(1)} ${x2} ${y2}`;
    return { key: `${from}-${to}`, d, delay: `${(i * 1.37) % 9}s`, dur: `${6 + (i % 4) * 1.5}s` };
  });
  readonly atlasCounts = (() => {
    const countries = new Set(['UK', 'Nigeria', 'South Africa', 'USA', 'Australia']);
    return `${Object.keys(PLACE_XY).length} places · ${countries.size} countries · 4 continents`;
  })();

  /** Live dateline, like a newspaper edition line. Ticks every second in the browser. */
  private now = signal(new Date());
  readonly dateline = computed(() => {
    const d = this.now();
    const date = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
    const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/London' });
    return `${date} · ${time} in Birmingham`;
  });
  readonly datelineShort = computed(() => {
    const d = this.now();
    const date = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/London' });
    const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/London' });
    return `${date} · ${time} Birmingham`;
  });

  /** Stamped when the site is built, so it moves forward with every deploy. */
  readonly lastUpdated = (() => {
    const iso = this.transferState.get(BUILT_KEY, null) ?? new Date().toISOString();
    if (!this.isBrowser) this.transferState.set(BUILT_KEY, iso);
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
  })();

  /** Wire strip items, with the live h-index filled in. */
  readonly wire = computed(() => {
    const h = this.hIndex() ?? 13;
    return WIRE_ITEMS.map((t) => (t === '{hIndex}' ? `h-index ${h}, refreshed from OpenAlex` : t));
  });

  /**
   * Cards show a paper's year only while it is under 10 months old, so the front of
   * the site never looks dated. The year stays in the summary pop-up and citation.
   */
  readonly cardYears = PUBLICATIONS.map((p) => {
    const published = new Date(p.published ?? `${p.year}-12-31`);
    const tenMonths = 10 * 30.44 * 24 * 60 * 60 * 1000;
    return Number.isNaN(published.getTime()) || Date.now() - published.getTime() > tenMonths ? '' : p.year;
  });
  readonly moments = MOMENTS;
  readonly nomination = NOMINATION;
  readonly links = PROFILE_LINKS;
  readonly tiles = TILES;

  /** Hero portrait, bundled with the site so it is in the very first paint. */
  readonly portrait = '/assets/portrait-hero.webp';

  /** Live h-index from OpenAlex. Falls back to the figure in edition.data.ts. */
  private hIndex = signal<number | null>(this.transferState.get(H_INDEX_KEY, null));

  /** Testimonials, hard-coded in edition.data.ts so they render with the page. */
  readonly quotes = signal(QUOTES);

  /** 0 → 1 progress of the stats count-up. Server render shows final values. */
  private progress = signal(1);
  readonly heroStats = computed(() => {
    const eased = 1 - Math.pow(1 - this.progress(), 3);
    const h = this.hIndex();
    return HERO_STATS.map((s) => {
      const target = s.live === 'hIndex' && h ? h : s.value;
      return {
        label: s.label,
        live: !!s.live,
        value: Math.round(target * eased).toLocaleString('en-GB') + (s.suffix ?? ''),
      };
    });
  });

  /**
   * Awards from the old Contentful entry, fetched once at build time and baked into
   * the page (no runtime request). Temporary until the list is confirmed and hard-coded.
   */
  readonly awards = signal<Award[]>(this.transferState.get(AWARDS_KEY, FALLBACK_AWARDS));

  /** "Invite Kemi to speak" form, submitted to Netlify Forms. */
  readonly speakOpen = signal(false);
  readonly sendState = signal<SendState>('idle');

  readonly citeStyle = signal<CiteStyle>('apa');
  readonly copied = signal(false);

  readonly open = signal<Open>(null);
  readonly modal = computed<ModalView | null>(() => {
    const o = this.open();
    if (!o) return null;
    if (o.kind === 'award') {
      const n = NOMINATION;
      return {
        eyebrow: `${n.programme} · ${n.year}`,
        title: n.award,
        meta: n.when,
        body: n.body,
        cert: {
          img: n.certImg,
          alt: n.certAlt,
          pdf: n.certPdf,
          fileName: 'Kemi Yekini - Nomination Certificate - Birmingham Excellence Award 2026-27.pdf',
          voteHref: n.voteHref,
        },
      };
    }
    if (o.kind === 'pub') {
      const p = PUBLICATIONS[o.index];
      return {
        eyebrow: `${p.venue} · ${p.year}`,
        title: p.title,
        meta: p.authors,
        body: p.body,
        href: p.href,
        linkText: 'Read the paper',
        cite: p.cite ? { apa: formatCitation(p.cite, 'apa'), harvard: formatCitation(p.cite, 'harvard') } : undefined,
      };
    }
    const s = STORIES[o.index];
    return {
      eyebrow: s.place,
      title: s.title,
      img: s.img,
      imgPosition: s.imgPosition,
      body: s.body,
      href: s.href,
      linkText: s.linkText,
    };
  });

  @ViewChild('root') rootRef?: ElementRef<HTMLElement>;
  @ViewChild('stage') stageRef?: ElementRef<HTMLElement>;
  @ViewChild('pin') pinRef?: ElementRef<HTMLElement>;
  @ViewChild('closeButton') closeButton?: ElementRef<HTMLButtonElement>;

  private raf = 0;
  private lastFocus: HTMLElement | null = null;
  private teardown: Array<() => void> = [];

  constructor() {
    afterNextRender(() => {
      this.startAmbient();
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reduce) return;
      this.startCountUp();
      this.startHeroMotion();
      this.startRevealFallback();
    });
  }

  ngOnInit(): void {
    this.loadHIndex();
    this.loadAwards();
  }

  /** Baked in at build time, then refreshed in the browser so it stays current. */
  private async loadHIndex(): Promise<void> {
    const done = this.pendingTasks.add();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(OPENALEX_AUTHOR, { signal: controller.signal });
      const json = await res.json();
      const h = Number(json?.summary_stats?.h_index);
      if (h > 0) {
        this.hIndex.set(h);
        this.transferState.set(H_INDEX_KEY, h);
      }
    } catch {
      /* keep the fallback figure */
    } finally {
      clearTimeout(timer);
      done();
    }
  }

  /** Server/prerender only: the browser reuses what the build baked in. */
  private loadAwards(): void {
    if (this.isBrowser || this.transferState.hasKey(AWARDS_KEY)) return;
    const done = this.pendingTasks.add();
    this.contentful.getEntriesByContentType('accoladesPage').subscribe({
      next: (data: any) => {
        const fromCms: Award[] = (data?.items?.[0]?.fields?.accolades ?? [])
          .map((a: any) => ({ title: a?.fields?.title ?? '', detail: richText(a?.fields?.description) }))
          .filter((a: Award) => a.title);
        const hasSwan = fromCms.some((a) => /SWAN|Best Female/i.test(a.title + a.detail));
        const awards = hasSwan ? fromCms : [...fromCms, ...FALLBACK_AWARDS];
        this.awards.set(awards);
        this.transferState.set(AWARDS_KEY, awards);
        done();
      },
      error: () => done(),
    });
  }

  ngOnDestroy(): void {
    if (!this.isBrowser) return;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.teardown.forEach((fn) => fn());
    document.body.style.overflow = '';
  }

  private startCountUp(): void {
    this.progress.set(0);
    const start = performance.now() + 450;
    const duration = 1700;
    const tick = (now: number) => {
      const p = Math.max(0, Math.min(1, (now - start) / duration));
      this.progress.set(p);
      if (p < 1) this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  /**
   * Pins the cover and writes scroll progress (0 → 1) to --p on the stage.
   * CSS turns --p into the portrait receding and the statement arriving.
   * Works in every browser, phones included. When the cover is taller than the
   * screen (phones), it sticks by its bottom edge so the copy scrolls past first.
   */
  private startHeroMotion(): void {
    const stage = this.stageRef?.nativeElement;
    const pin = this.pinRef?.nativeElement;
    if (!stage || !pin) return;
    stage.classList.add('is-live');

    let queued = false;
    const update = () => {
      queued = false;
      const vh = window.innerHeight;
      const pinH = pin.offsetHeight;
      const lead = Math.max(0, pinH - vh);
      const range = Math.max(1, stage.offsetHeight - pinH);
      const scrolled = -stage.getBoundingClientRect().top;
      const p = Math.min(1, Math.max(0, (scrolled - lead) / range));
      stage.style.setProperty('--p', p.toFixed(4));
    };
    const onScroll = () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(update);
      }
    };
    const measure = () => {
      pin.style.top = `${Math.min(0, window.innerHeight - pin.offsetHeight)}px`;
      update();
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', measure);
    this.teardown.push(() => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', measure);
    });
    measure();
  }

  /** Clock, reading progress and the cursor light on cards. Quiet, and always real. */
  private startAmbient(): void {
    const clock = window.setInterval(() => this.now.set(new Date()), 1000);
    this.now.set(new Date());

    const root = this.rootRef?.nativeElement;
    let queued = false;
    const progress = () => {
      queued = false;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const read = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      root?.style.setProperty('--read', read.toFixed(4));
    };
    const onScroll = () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(progress);
      }
    };
    const onPointer = (e: PointerEvent) => {
      const card = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-glow]');
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - r.left}px`);
      card.style.setProperty('--my', `${e.clientY - r.top}px`);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    root?.addEventListener('pointermove', onPointer, { passive: true });
    progress();
    this.teardown.push(() => {
      window.clearInterval(clock);
      window.removeEventListener('scroll', onScroll);
      root?.removeEventListener('pointermove', onPointer);
    });
  }

  /** Browsers without CSS scroll-driven animations get reveal-on-scroll instead. */
  private startRevealFallback(): void {
    const root = this.rootRef?.nativeElement;
    if (!root || CSS.supports?.('animation-timeline: view()') || !('IntersectionObserver' in window)) return;
    root.classList.add('ed-io');
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add('is-in');
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    );
    root.querySelectorAll('.ed-rise, .ed-pop, .ed-slide, .ed-cover, .ed-secthead').forEach((el) => io.observe(el));
    this.teardown.push(() => io.disconnect());
  }

  setCiteStyle(style: CiteStyle): void {
    this.citeStyle.set(style);
    this.copied.set(false);
  }

  /** Copies the citation, keeping italics when pasted into Word or Google Docs. */
  async copyCitation(): Promise<void> {
    const c = this.modal()?.cite?.[this.citeStyle()];
    if (!c || !this.isBrowser) return;
    try {
      if ('ClipboardItem' in window && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': new Blob([c.text], { type: 'text/plain' }),
            'text/html': new Blob([c.html], { type: 'text/html' }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(c.text);
      }
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2200);
    } catch {
      /* clipboard blocked: the citation text stays selectable on screen */
    }
  }

  openSpeak(): void {
    if (this.isBrowser) {
      this.lastFocus = document.activeElement as HTMLElement | null;
      document.body.style.overflow = 'hidden';
    }
    this.sendState.set('idle');
    this.speakOpen.set(true);
    setTimeout(() => this.closeButton?.nativeElement.focus());
  }

  /** Posts to the static skeleton file, as Netlify requires for SSR sites. */
  async sendInvite(event: Event): Promise<void> {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    this.sendState.set('sending');
    try {
      const body = new URLSearchParams(new FormData(form) as any).toString();
      const res = await fetch('/__forms.html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
      if (!res.ok) throw new Error(String(res.status));
      this.sendState.set('sent');
      form.reset();
    } catch {
      this.sendState.set('error');
    }
  }

  openPub(index: number): void {
    this.show({ kind: 'pub', index });
  }

  openStory(index: number): void {
    this.show({ kind: 'story', index });
  }

  openAward(): void {
    this.show({ kind: 'award' });
  }

  private show(o: Open): void {
    if (this.isBrowser) {
      this.lastFocus = document.activeElement as HTMLElement | null;
      document.body.style.overflow = 'hidden';
    }
    this.copied.set(false);
    this.open.set(o);
    setTimeout(() => this.closeButton?.nativeElement.focus());
  }

  @HostListener('document:keydown.escape')
  close(): void {
    if (!this.open() && !this.speakOpen()) return;
    this.open.set(null);
    this.speakOpen.set(false);
    if (this.isBrowser) {
      document.body.style.overflow = '';
      this.lastFocus?.focus();
    }
  }
}
