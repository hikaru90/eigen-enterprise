<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageProps } from './$types'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Label } from '$lib/components/ui/label'
  import { Textarea } from '$lib/components/ui/textarea'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { docTitle } from '$lib/shell/title'
  import { m } from '$lib/paraglide/messages.js'

  let { data, form }: PageProps = $props()
  const feedback = (action: string) =>
    form && form.action === action ? (form as { ok?: boolean; error?: string }) : null
  const checkError = $derived(shownErrorOf(feedback('check')))
  const resumeError = $derived(shownErrorOf(feedback('resume')))

  const BAND_LABEL: Record<string, () => string> = {
    unjudged: m.email_reputation_band_unjudged_long,
    healthy: m.email_reputation_band_healthy,
    watch: m.email_reputation_band_watch,
    held: m.email_reputation_band_held,
    paused: m.email_reputation_band_paused,
  }
  const BAND_COPY: Record<string, () => string> = {
    unjudged: m.email_reputation_copy_unjudged,
    healthy: m.email_reputation_copy_healthy,
    watch: m.email_reputation_copy_watch,
    held: m.email_reputation_copy_held,
    paused: m.email_reputation_copy_paused,
  }
  const bandLabel = (band: string) => BAND_LABEL[band]?.() ?? band
  const problem = (band: string) => band === 'held' || band === 'paused'
  const pct = (r: number | null) => (r === null ? '—' : `${(r * 100).toFixed(r < 0.01 ? 2 : 1)}%`)
  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
</script>

<svelte:head><title>{docTitle(m.email_reputation_title(), m.wish_area_email())}</title></svelte:head>

<SectionHeader
  title={m.email_reputation_title()}
  description={m.email_reputation_description()}
/>

{#if !data.configured}
  <p class="mt-4 text-sm text-muted-foreground" data-testid="reputation-not-configured">
    {m.email_reputation_not_configured()} <a class="underline underline-offset-4" href={resolve('/m/email/setup')}
      >{m.email_reputation_set_it_up()}</a
    > {m.email_mailboxes_first()}
  </p>
{:else}
  {@const r = data.reputation}
  <div class="mt-5 grid gap-x-10 gap-y-6 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
    <section aria-labelledby="reputation-state">
      <div
        class="rounded-lg border px-4 py-4 sm:px-5 {problem(r.band)
          ? 'border-destructive/50'
          : 'border-border'}"
        data-testid="reputation-state"
        data-band={r.band}
      >
        <div class="flex flex-wrap items-center justify-between gap-3">
          <Heading level={3}
            id="reputation-state"
            class="{problem(r.band) ? 'text-destructive' : ''}"
          >
            {bandLabel(r.band)}
          </Heading>
          {#if data.email.isAdmin}
            <form method="POST" action="?/check" use:enhance>
              <Button type="submit" variant="outline" data-testid="reputation-check"
                >{m.email_reputation_check_now()}</Button
              >
            </form>
          {/if}
        </div>
        <p class="mt-1 text-sm text-muted-foreground">{BAND_COPY[r.band]?.()}</p>
        {#if checkError}<ErrorNotice {...checkError} class="mt-2" />{/if}

        <dl class="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
          <div>
            <dt class="text-xs text-muted-foreground">{m.email_reputation_bounce_rate()}</dt>
            <dd class="mt-0.5 type-section tabular-nums" data-testid="reputation-bounce-rate">
              {pct(r.rates.bounceRate)}
            </dd>
            <dd class="text-xs text-muted-foreground">
              {m.email_reputation_of_review({
                count: r.rates.bounces,
                recipients: r.rates.recipients,
                review: pct(data.criteria.thresholds.bounce.review),
              })}
            </dd>
          </div>
          <div>
            <dt class="text-xs text-muted-foreground">{m.email_reputation_complaint_rate()}</dt>
            <dd class="mt-0.5 type-section tabular-nums" data-testid="reputation-complaint-rate">
              {pct(r.rates.complaintRate)}
            </dd>
            <dd class="text-xs text-muted-foreground">
              {m.email_reputation_of_review({
                count: r.rates.complaints,
                recipients: r.rates.recipients,
                review: pct(data.criteria.thresholds.complaint.review),
              })}
            </dd>
          </div>
          <div>
            <dt class="text-xs text-muted-foreground">{m.email_reputation_amazon_says()}</dt>
            <dd class="mt-0.5 text-sm" data-testid="reputation-amazon">
              {#if !r.amazon}{m.email_reputation_not_read()}{:else if r.amazon.mode === 'own'}{r.amazon.enforcement ===
                'HEALTHY'
                  ? m.email_reputation_band_healthy()
                  : r.amazon.enforcement === 'PROBATION'
                    ? m.email_reputation_under_review()
                    : m.coworkers_rhythm_paused()}{r.amazon.sendingEnabled ? '' : ` · ${m.email_reputation_sending_off()}`}{:else}{r.amazon
                  .sendingStatus === 'ENABLED'
                  ? m.email_managed_sending()
                  : r.amazon.sendingStatus === 'REINSTATED'
                    ? m.email_reputation_sending_again()
                    : m.coworkers_rhythm_paused()}{/if}
            </dd>
            {#if r.lastCheck}<dd class="text-xs text-muted-foreground">
                {m.email_reputation_checked({ when: when(r.lastCheck.at) })}
              </dd>{/if}
          </div>
        </dl>

        {#if r.reasons.length > 0}
          <ul class="mt-4 list-disc space-y-1 pl-5 text-sm" data-testid="reputation-reasons">
            {#each r.reasons as reason (reason)}<li>{reason}</li>{/each}
          </ul>
        {/if}
        {#if r.lastCheck?.amazonError}
          <p class="mt-3 text-xs text-destructive" data-testid="reputation-amazon-error">
            {m.email_reputation_amazon_error({ error: r.lastCheck.amazonError })}
          </p>
        {/if}
        {#if !r.tracking}
          <p class="mt-3 text-xs text-muted-foreground" data-testid="reputation-no-tracking">
            {m.email_reputation_no_tracking()} <a
              class="underline underline-offset-4"
              href={resolve('/m/email/setup')}>{m.email_setup_account()}</a
            >.
          </p>
        {/if}
      </div>

      {#if data.email.isAdmin && (r.sendingHeld || r.slices.some((s) => s.band === 'held')) && r.band !== 'paused'}
        <form
          method="POST"
          action="?/resume"
          class="mt-4 grid max-w-2xl gap-2"
          use:enhance
          data-testid="reputation-resume"
        >
          <Label for="resume-reason">{m.email_reputation_resume()}</Label>
          <p class="text-xs text-muted-foreground">
            {m.email_reputation_resume_hint()}
          </p>
          <Textarea
            id="resume-reason"
            name="reason"
            required
            maxlength={500}
            rows={2}
            placeholder={m.email_reputation_resume_placeholder()}
          />
          <div><Button type="submit" variant="outline">{m.email_reputation_resume()}</Button></div>
          {#if resumeError}<ErrorNotice {...resumeError} />{/if}
        </form>
      {/if}

      <section class="mt-8" aria-labelledby="reputation-flagged">
        <Heading level={3} id="reputation-flagged">{m.email_reputation_flagged()}</Heading>
        {#if r.slices.length === 0}
          <p class="mt-2 text-sm text-muted-foreground" data-testid="reputation-flagged-empty">
            {m.email_reputation_flagged_empty()}
          </p>
        {:else}
          <ul
            class="mt-2 divide-y divide-border rounded-lg border border-border"
            data-testid="reputation-flagged"
          >
            {#each r.slices as s (`${s.dimension}:${s.value}`)}
              <li
                class="px-4 py-3 sm:px-5"
                data-testid={`flagged-${s.dimension}`}
                data-band={s.band}
              >
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span class="min-w-0 flex-1 truncate text-sm font-medium">
                    {#if s.flowId}<a
                        class="underline underline-offset-4"
                        href={resolve(`/m/email/marketing/flows/${s.flowId}`)}
                        >{s.label}</a
                      >{:else if s.campaignId}<a
                        class="underline underline-offset-4"
                        href={resolve(`/m/email/marketing/campaigns/${s.campaignId}`)}
                        >{s.label}</a
                      >{:else if s.apiKey}<a
                        class="underline underline-offset-4"
                        href={resolve('/m/email/api')}>{s.label}</a
                      >{:else}{s.label}{/if}
                  </span>
                  <span
                    class="text-xs {s.band === 'held'
                      ? 'text-destructive'
                      : 'text-muted-foreground'}">{s.band === 'held' ? m.email_reputation_on_hold() : m.email_reputation_band_watch()}</span
                  >
                  <span class="text-xs text-muted-foreground tabular-nums"
                    >{m.email_reputation_slice_rates({ bounced: pct(s.bounceRate), spam: pct(s.complaintRate), recipients: s.recipients })}</span
                  >
                </div>
                {#each s.reasons as reason (reason)}<p class="mt-1 text-xs text-muted-foreground">
                    {reason}
                  </p>{/each}
              </li>
            {/each}
          </ul>
        {/if}
      </section>

      <section class="mt-8" aria-labelledby="reputation-history">
        <Heading level={3} id="reputation-history">{m.email_reputation_history()}</Heading>
        {#if data.history.length === 0}
          <p class="mt-2 text-sm text-muted-foreground">
            {m.email_reputation_history_empty()}
          </p>
        {:else}
          <div class="mt-2 overflow-x-auto rounded-lg border border-border">
            <table class="w-full text-sm" data-testid="reputation-history">
              <thead class="text-left text-xs text-muted-foreground">
                <tr>
                  <th class="px-4 py-2 font-normal">{m.email_reputation_col_checked()}</th>
                  <th class="px-4 py-2 font-normal">{m.email_reputation_col_state()}</th>
                  <th class="px-4 py-2 text-right font-normal">{m.email_reputation_col_bounces()}</th>
                  <th class="px-4 py-2 text-right font-normal">{m.email_reputation_col_spam()}</th>
                  <th class="px-4 py-2 text-right font-normal">{m.email_reputation_col_recipients()}</th>
                  <th class="px-4 py-2 font-normal">{m.email_reputation_col_amazon()}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border">
                {#each data.history as c (c.id)}
                  <tr>
                    <td class="px-4 py-2 whitespace-nowrap">{when(c.at)}</td>
                    <td class="px-4 py-2 {problem(c.band) ? 'text-destructive' : ''}"
                      >{bandLabel(c.band)}</td
                    >
                    <td class="px-4 py-2 text-right tabular-nums">{pct(c.bounceRate)}</td>
                    <td class="px-4 py-2 text-right tabular-nums">{pct(c.complaintRate)}</td>
                    <td class="px-4 py-2 text-right tabular-nums">{c.recipients}</td>
                    <td class="px-4 py-2 text-xs text-muted-foreground"
                      >{c.amazonError ? m.email_reputation_not_readable() : (c.amazon ?? '—')}</td
                    >
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </section>
    </section>

    <aside class="flex flex-col gap-6 text-sm" aria-label={m.email_reputation_criteria_label()}>
      <div class="rounded-lg border border-border px-4 py-3">
        <Heading level={3}>{m.email_reputation_criteria()}</Heading>
        <ul class="mt-2 space-y-1.5 text-muted-foreground">
          <li>
            {m.email_reputation_criteria_bounces({
              watch: pct(data.criteria.thresholds.bounce.watch),
              review: pct(data.criteria.thresholds.bounce.review),
              pause: pct(data.criteria.thresholds.bounce.pause),
            })}
          </li>
          <li>
            {m.email_reputation_criteria_complaints({
              review: pct(data.criteria.thresholds.complaint.review),
              pause: pct(data.criteria.thresholds.complaint.pause),
            })}
          </li>
          <li>
            {r.since
              ? m.email_reputation_criteria_window_since({
                  mails: data.criteria.window.mails.toLocaleString(),
                  days: data.criteria.window.days,
                  since: when(r.since),
                  bounce: data.criteria.volume.bounce,
                  complaint: data.criteria.volume.complaint.toLocaleString(),
                })
              : m.email_reputation_criteria_window({
                  mails: data.criteria.window.mails.toLocaleString(),
                  days: data.criteria.window.days,
                  bounce: data.criteria.volume.bounce,
                  complaint: data.criteria.volume.complaint.toLocaleString(),
                })}
          </li>
          <li>{m.email_reputation_criteria_permanent()}</li>
          <li>{m.email_reputation_criteria_system()}</li>
        </ul>
      </div>
      {#if data.resumes.length > 0}
        <div class="rounded-lg border border-border px-4 py-3" data-testid="reputation-resumes">
          <Heading level={3}>{m.email_reputation_resumes()}</Heading>
          <ul class="mt-2 space-y-2">
            {#each data.resumes as x (x.id)}
              <li>
                <span class="text-xs text-muted-foreground"
                  >{when(x.at)} · {m.email_reputation_resume_was({ band: bandLabel(x.band), bounced: pct(x.bounceRate) })}</span
                >
                <p>{x.reason}</p>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    </aside>
  </div>
{/if}
