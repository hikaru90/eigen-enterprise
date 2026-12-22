<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import { onMount } from 'svelte'
  import { fly } from 'svelte/transition'
  import { invalidateAll } from '$app/navigation'
  import { modelsForSlot, OWN_MODEL_SLOTS, type OwnModel } from '$lib/ai/own-models'
  import type { AiCreditView } from '$lib/ai-usage/credit'
  import AiCreditBuy from '$lib/components/ai-credit/ai-credit-buy.svelte'
  import BootOpening from '$lib/components/boot-opening.svelte'
  import BootOrb from '$lib/components/boot-orb.svelte'
  import DomainBuy from '$lib/components/domains/domain-buy.svelte'
  import DomainConnect from '$lib/components/domains/domain-connect.svelte'
  import DomainProgress from '$lib/components/domains/domain-progress.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import FirstRunContinue from '$lib/components/first-run-continue.svelte'
  import FirstRunSecondary from '$lib/components/first-run-secondary.svelte'
  import ModelPicker from '$lib/components/settings/model-picker.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import { Label } from '$lib/components/ui/label'
  import type { ConnectedDomain } from '$lib/domains/connected'
  import type { BoughtDomain } from '$lib/domains/contract'
  import { EMPTY_REGISTRANT, type RegistrantDefaults } from '$lib/domains/registrant-defaults'
  import {
    BOOT_MS,
    HELLO_MS,
    bootTimers,
    openBootSequence,
    watchReducedMotion,
  } from '$lib/onboarding/boot-sequence'
  import { m } from '$lib/paraglide/messages.js'
  import { isSoundEnabled, playActPulse, playConnectChime } from '$lib/sound/boot-sound'
  import { cancelSpeak, speak } from '$lib/speech/tts'

  let {
    providerReady = false,
    needsMail = false,
    domainSetup = null,
    aiCredit = null,
    domainPollMs = 5000,
    bootMs = BOOT_MS,
    helloMs = HELLO_MS,
    byokUiEnabled = true,
    displayName = null,
    oncomplete,
    onentered,
  }: {
    /** The company's AI works. When it does not, the tour asks for the company's own key. */
    providerReady?: boolean
    /** The company may bring its own AI key here (hosted too, owner 2026-12-16). */
    byokUiEnabled?: boolean
    /** The owner hasn't set up company email yet (sign-in codes depend on it). */
    needsMail?: boolean
    /**
     * How the Domain and Email acts work here (plan/managed-domains.md): with
     * eigenEnterprise Mail (no keys) and whether this box can buy a domain.
     * Absent = a self-hosted box: "I have a domain", then your own Amazon SES.
     * hostedAddress: the free <slug>.eigenenterprise.app of a company hosted by
     * eigenEnterprise (plan/hosted-address.md); it replaces "Skip this step".
     */
    domainSetup?: {
      managedMail: boolean
      canBuy: boolean
      registrant: RegistrantDefaults | null
      hostedAddress: { mailDomain: string; siteHost: string } | null
    } | null
    /** Prepaid AI (a hosted plan): its credit. With none left the tour offers to buy some; AI stays off until then. */
    aiCredit?: AiCreditView | null
    /** How often the bought domain's progress is read (tests shorten it). */
    domainPollMs?: number
    /** How long the boot light holds before the greeting (tests shorten it). */
    bootMs?: number
    /** How long the greeting holds before the tour goes on (tests shorten it). */
    helloMs?: number
    displayName?: string | null
    /** ai: the assistant can answer (AI is connected, and a prepaid company has credit). */
    oncomplete?: (detail: { name: string | null; ai: boolean }) => void
    /** The setup stamp is saved and page data reloaded: the chat is up. */
    onentered?: () => void
  } = $props()

  /**
   * The boot sequence (phase-2e): a cinematic first run, not a form wizard.
   * Every act carries tangible purpose or it does not exist
   * (see .pi/skills/tangible-purpose-ui/SKILL.md):
   *   boot → hello → name (only if unknown) → lines (one per step) →
   *   domain → mail (owner only, until login-code email works: the company's
   *   domain first — bought here, one it already has, or skipped — then the
   *   sender address on it) → credit (a hosted plan without AI credit: buy some, use
   *   the company's own AI key, or start without AI) → key (the own key: chosen there, or
   *   no AI on this server yet) → handoff into the chat, where the AI takes over.
   * AI is eigenInference or the company's own key at any provider it chose: one address and
   * one key, no provider list (owner, 2026-12-22).
   * Every step has a visible Continue and Back; "Skip for now" stays a muted
   * corner link — completing and skipping mean the same thing.
   */
  type OwnSlot = (typeof OWN_MODEL_SLOTS)[number]
  const SLOT_TEXT: Record<OwnSlot, { label: () => string; hint: () => string }> = {
    chat: { label: () => m.settings_llm_slot_chat(), hint: () => m.settings_llm_slot_chat_hint() },
    decision: { label: () => m.settings_llm_slot_decision(), hint: () => m.settings_llm_slot_decision_hint() },
    embedding: { label: () => m.settings_llm_search(), hint: () => m.welcome_provider_search_hint() },
    stt: { label: () => m.settings_llm_slot_stt(), hint: () => m.settings_llm_slot_stt_hint() },
    tts: { label: () => m.settings_llm_slot_tts(), hint: () => m.settings_llm_slot_tts_hint() },
  }
  type Act = 'boot' | 'hello' | 'name' | 'lines' | 'domain' | 'mail' | 'credit' | 'key'

  type Line = { text: string; quiet?: boolean }
  // Functions, not constants: every read follows the current locale.
  const baseLines = (): Line[] => [
    { text: m.welcome_line_os() },
    { text: m.welcome_line_you_talk(), quiet: true },
    { text: m.welcome_line_modular() },
    { text: m.welcome_line_fabric() },
    { text: m.welcome_line_start() },
  ]
  const loginLine = (): Line => ({ text: m.welcome_line_login() })

  const keyHeading = () => m.welcome_provider_title()
  const mailHeading = () => m.welcome_mail_heading()
  const domainHeading = () => m.welcome_domain_heading()
  const senderHeading = () => m.welcome_sender_heading()

  /** Common Amazon SES regions, in plain words. */
  const sesRegions = (): Array<{ id: string; label: string }> => [
    { id: 'eu-central-1', label: m.welcome_ses_region({ area: m.welcome_ses_area_europe(), city: m.welcome_ses_city_frankfurt(), id: 'eu-central-1' }) },
    { id: 'eu-west-1', label: m.welcome_ses_region({ area: m.welcome_ses_area_europe(), city: m.welcome_ses_city_ireland(), id: 'eu-west-1' }) },
    { id: 'eu-west-2', label: m.welcome_ses_region({ area: m.welcome_ses_area_europe(), city: m.welcome_ses_city_london(), id: 'eu-west-2' }) },
    { id: 'eu-west-3', label: m.welcome_ses_region({ area: m.welcome_ses_area_europe(), city: m.welcome_ses_city_paris(), id: 'eu-west-3' }) },
    { id: 'eu-north-1', label: m.welcome_ses_region({ area: m.welcome_ses_area_europe(), city: m.welcome_ses_city_stockholm(), id: 'eu-north-1' }) },
    { id: 'us-east-1', label: m.welcome_ses_region({ area: m.welcome_ses_area_us_east(), city: m.welcome_ses_city_virginia(), id: 'us-east-1' }) },
    { id: 'us-east-2', label: m.welcome_ses_region({ area: m.welcome_ses_area_us_east(), city: m.welcome_ses_city_ohio(), id: 'us-east-2' }) },
    { id: 'us-west-2', label: m.welcome_ses_region({ area: m.welcome_ses_area_us_west(), city: m.welcome_ses_city_oregon(), id: 'us-west-2' }) },
    { id: 'ca-central-1', label: m.welcome_ses_region_plain({ area: m.welcome_ses_area_canada(), id: 'ca-central-1' }) },
    { id: 'ap-south-1', label: m.welcome_ses_region({ area: m.welcome_ses_area_asia_pacific(), city: m.welcome_ses_city_mumbai(), id: 'ap-south-1' }) },
    { id: 'ap-southeast-1', label: m.welcome_ses_region({ area: m.welcome_ses_area_asia_pacific(), city: m.welcome_ses_city_singapore(), id: 'ap-southeast-1' }) },
    { id: 'ap-southeast-2', label: m.welcome_ses_region({ area: m.welcome_ses_area_asia_pacific(), city: m.welcome_ses_city_sydney(), id: 'ap-southeast-2' }) },
    { id: 'ap-northeast-1', label: m.welcome_ses_region({ area: m.welcome_ses_area_asia_pacific(), city: m.welcome_ses_city_tokyo(), id: 'ap-northeast-1' }) },
    { id: 'sa-east-1', label: m.welcome_ses_region({ area: m.welcome_ses_area_south_america(), city: m.welcome_ses_city_sao_paulo(), id: 'sa-east-1' }) },
  ]

  // Captured at boot on purpose: an invalidateAll refetch mid-flow (e.g. after
  // email is saved) must not reshuffle the steps under the user.
  // svelte-ignore state_referenced_locally
  const askMail = needsMail
  // svelte-ignore state_referenced_locally
  const askCredit = aiCredit !== null && aiCredit.leftEur <= 0
  /** The credit just bought here. */
  let boughtCredit = $state<AiCreditView | null>(null)
  /** The company's own AI key, connected here (it then runs on it, not on credit). */
  let ownKeyConnected = $state(false)
  let keyUrl = $state('')
  let keySecret = $state('')
  let keySaving = $state(false)
  let keyError = $state<string | null>(null)
  /** What the provider offers, read with its key; then a model is chosen for every category. */
  let keyOffer = $state<{ models: OwnModel[]; suggested: Record<OwnSlot, string | null>; embeddingFixed: string | null } | null>(null)
  let keyModels = $state<Record<OwnSlot, string>>({ chat: '', decision: '', embedding: '', stt: '', tts: '' })
  let keyVoice = $state('')
  const keyVoices = $derived.by(() => {
    const listed = keyOffer?.models.find((o) => o.id === keyModels.tts)
    return listed ? listed.voices : []
  })
  const keyModelsFilled = $derived(OWN_MODEL_SLOTS.every((slot) => keyModels[slot] !== ''))
  // svelte-ignore state_referenced_locally
  const askKey = !providerReady && byokUiEnabled
  // svelte-ignore state_referenced_locally
  const setup = domainSetup
  const managedMail = setup?.managedMail ?? false
  const canBuy = setup?.canBuy ?? false
  const hostedAddress = setup?.hostedAddress ?? null
  const lines: Line[] = $derived(askMail ? [...baseLines(), loginLine()] : baseLines())

  let act = $state<Act>('boot')
  let lineIndex = $state(0)
  // The asked name is captured at boot time on purpose: a prop change mid-flow
  // (invalidateAll refetch) must not re-run or mutate the ask.
  // svelte-ignore state_referenced_locally
  let savedName = $state<string | null>(displayName)
  let nameInput = $state('')
  let nameError = $state<string | null>(null)
  let savingName = $state(false)
  let completing = $state(false)
  let mailRegion = $state('eu-central-1')
  let mailAccessKeyId = $state('')
  let mailSecretAccessKey = $state('')
  let mailFrom = $state('')
  let mailSaving = $state(false)
  let mailError = $state<string | null>(null)
  /** Amazon still has to confirm the send-from address (409 verify_sender). */
  let mailVerifyAddress = $state<string | null>(null)
  let mailSentTo = $state<string | null>(null)
  /** The Domain act: which way the owner chose (null = still choosing). */
  let domainChoice = $state<'buy' | 'have' | null>(null)
  /** A purchase the control plane accepted (or one found on the way): its progress shows. */
  let bought = $state<{ name: string } | null>(null)
  let boughtFailed = $state<string | null>(null)
  /** Moves on by itself once, when the bought domain turns ready. */
  let boughtAutoContinued = false
  let connected = $state<ConnectedDomain | null>(null)
  let domainError = $state<string | null>(null)
  /** The domain the Email act sends from (managed); null when skipped. */
  let domainName = $state<string | null>(null)
  /** The owner chose "Skip this step" in the Domain act. */
  let domainSkipped = $state(false)
  let hostedSaving = $state(false)
  let hostedError = $state<string | null>(null)
  let senderLocal = $state('hello')
  let senderSaving = $state(false)
  let senderError = $state<string | null>(null)
  let senderSet = $state<{ address: string; ready: boolean } | null>(null)
  let error = $state<string | null>(null)
  let reducedMotion = $state(false)

  const motion = $derived(reducedMotion ? 0 : 1)
  const isLastLine = $derived(lineIndex === lines.length - 1)
  /** The last line ends the tour itself when nothing is left to set up. */
  const lastLineBegins = $derived(!askMail && !askCredit && !askKey)

  const timers = bootTimers()
  const later = timers.later

  /** Acts visited, for Back. Boot and hello are the opening, not stops to return to. */
  let history = $state<Act[]>([])

  function advanceTo(next: Act, play = true): void {
    if (act === next) return
    if (act !== 'boot' && act !== 'hello') history = [...history, act]
    act = next
    if (next === 'lines') lineIndex = 0
    if (next === 'domain' && canBuy && !bought) void resumePurchase()
    // The opening breathes on its own; the timer starts when the act appears,
    // so it can never fire early.
    if (next === 'hello') later(() => act === 'hello' && enterFromHello(), helloMs)
    if (play && isSoundEnabled()) playActPulse()
    // The voice speaks the act as it appears (the Her layer); sound and voice
    // are independent toggles.
    if (next === 'hello') speak(greeting)
    else if (next === 'name') speak(m.welcome_name_question())
    else if (next === 'lines') speak(lines[0].text)
    else if (next === 'domain')
      speak(managedMail || canBuy ? domainHeading() : m.welcome_domain_own_heading())
    else if (next === 'key') speak(keyHeading())
    else if (next === 'mail') speak(managedMail ? senderHeading() : mailHeading())
    else if (next === 'credit') speak(m.welcome_credit_heading())
  }

  /** After the lines (and after email): AI credit where it is prepaid, the own key where there is no AI, else the handoff. */
  function afterMail(): void {
    if (askCredit && act !== 'credit') return advanceTo('credit')
    if (askKey && !ownKeyConnected) advanceTo('key')
    else void complete()
  }

  function nextLine(): void {
    if (completing) return
    if (!isLastLine) {
      lineIndex += 1
      if (isSoundEnabled()) playActPulse()
      speak(lines[lineIndex].text)
      return
    }
    if (askMail) advanceTo('domain')
    else afterMail()
  }

  function advanceFromClick(): void {
    if (completing || savingName) return
    if (act === 'boot') advanceTo('hello')
    else if (act === 'hello') enterFromHello()
    else if (act === 'lines') nextLine()
  }

  function goBack(): void {
    // Inside the Domain act, Back returns to the three choices — unless a purchase is already on its way.
    if (act === 'domain' && domainChoice !== null && !bought) {
      domainChoice = null
      connected = null
      domainError = null
      return
    }
    if (act === 'lines' && lineIndex > 0) {
      lineIndex -= 1
      return
    }
    const prev = history.at(-1)
    if (!prev) return
    history = history.slice(0, -1)
    act = prev
    if (prev === 'lines') lineIndex = lines.length - 1
  }

  function enterFromHello(): void {
    if (savedName) advanceTo('lines')
    else advanceTo('name')
  }

  async function submitName(): Promise<void> {
    if (savingName) return
    const name = nameInput.trim()
    nameError = null
    if (!name) {
      // A blank answer is a valid answer: no name, no call, no persistence.
      savedName = null
      advanceTo('lines', false)
      return
    }
    savingName = true
    try {
      const res = await fetch('/api/onboarding/name', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? m.welcome_name_save_failed({ status: res.status }))
      }
      savedName = name
      advanceTo('lines')
    } catch (err) {
      nameError = err instanceof Error ? err.message : String(err)
    } finally {
      savingName = false
    }
  }

  /**
   * Hands off to the chat: tells the parent FIRST (so the agent's greeting is
   * seeded before the swap), then persists "tour done" and refreshes. Fails
   * loud — a completion that silently failed would nag forever or never run.
   */
  let completed = false
  async function complete(): Promise<void> {
    if (completing || completed) return
    completing = true
    error = null
    oncomplete?.({ name: savedName, ai: ownKeyConnected || (providerReady && (!askCredit || boughtCredit !== null)) })
    try {
      const res = await fetch('/api/onboarding/welcome', { method: 'POST' })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? m.welcome_setup_save_failed({ status: res.status }))
      }
      completed = true
      await invalidateAll()
      onentered?.()
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    } finally {
      completing = false
    }
  }

  /** A purchase started earlier (a reload, or Settings › Domains) shows its progress instead of the choices. */
  async function resumePurchase(): Promise<void> {
    try {
      const res = await fetch('/api/domains')
      const body = (await res.json().catch(() => null)) as {
        domains?: BoughtDomain[]
        error?: string
      } | null
      if (!res.ok)
        throw new Error(body?.error ?? m.welcome_domains_read_failed({ status: res.status }))
      if (!Array.isArray(body?.domains)) throw new Error(m.welcome_domains_empty())
      const open =
        body.domains.find((d) => d.state === 'active') ??
        body.domains.find((d) => d.state !== 'failed')
      if (open && !bought) bought = { name: open.name }
    } catch (err) {
      domainError = err instanceof Error ? err.message : String(err)
    }
  }

  function onBought(detail: { name: string }): void {
    if (isSoundEnabled()) playConnectChime()
    boughtFailed = null
    bought = { name: detail.name }
  }

  /** The bought domain is ready: on to the sender address (once — Back can return here). */
  function onBoughtActive(): void {
    if (boughtAutoContinued || !bought) return
    boughtAutoContinued = true
    continueWithDomain(bought.name)
  }

  function continueWithDomain(name: string): void {
    domainName = name
    domainSkipped = false
    advanceTo('mail')
  }

  /** Hosted box: the free address (domains.use_hosted_address), then hello@ on it in the Email act. */
  async function useHostedAddress(): Promise<void> {
    if (hostedSaving || !hostedAddress) return
    hostedSaving = true
    hostedError = null
    try {
      const res = await fetch('/api/onboarding/hosted-address', { method: 'POST' })
      const body = (await res.json().catch(() => null)) as {
        mailDomain?: string
        error?: string
      } | null
      if (!res.ok)
        throw new Error(body?.error ?? m.welcome_hosted_address_failed({ status: res.status }))
      if (!body?.mailDomain) throw new Error(m.welcome_hosted_address_missing())
      if (isSoundEnabled()) playConnectChime()
      continueWithDomain(body.mailDomain)
    } catch (err) {
      hostedError = err instanceof Error ? err.message : String(err)
    } finally {
      hostedSaving = false
    }
  }

  function skipDomain(): void {
    domainName = null
    domainSkipped = true
    advanceTo('mail')
  }

  /** Self-hosted: the owner has a domain; the DNS records come from Amazon SES in the next act. */
  function haveOwnDomain(): void {
    domainSkipped = false
    advanceTo('mail')
  }

  /** Managed Email act: the sender address on the company's domain becomes the default sender. */
  async function submitSender(): Promise<void> {
    if (senderSaving || !domainName) return
    senderSaving = true
    senderError = null
    try {
      const res = await fetch('/api/onboarding/sender', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address: `${senderLocal.trim()}@${domainName}` }),
      })
      const body = (await res.json().catch(() => null)) as {
        address?: string
        ready?: boolean
        error?: string
      } | null
      if (!res.ok)
        throw new Error(body?.error ?? m.welcome_sender_save_failed({ status: res.status }))
      if (!body?.address) throw new Error(m.welcome_sender_no_address())
      senderSet = { address: body.address, ready: body.ready === true }
      if (isSoundEnabled()) playConnectChime()
    } catch (err) {
      senderError = err instanceof Error ? err.message : String(err)
    } finally {
      senderSaving = false
    }
  }

  type MailResponse = {
    ok?: boolean
    testSentTo?: string
    error?: string
    needs?: string
    emailFrom?: string
  }

  /** Save Amazon SES credentials — the server sends a real test email first. */
  async function submitMail(): Promise<void> {
    if (mailSaving) return
    mailSaving = true
    mailError = null
    mailVerifyAddress = null
    try {
      const res = await fetch('/api/onboarding/mail', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          region: mailRegion,
          accessKeyId: mailAccessKeyId.trim(),
          secretAccessKey: mailSecretAccessKey,
          emailFrom: mailFrom.trim(),
        }),
      })
      const body = (await res.json().catch(() => null)) as MailResponse | null
      if (res.status === 409 && body?.needs === 'verify_sender') {
        if (!body.emailFrom)
          throw new Error(m.welcome_mail_verify_no_address())
        mailVerifyAddress = body.emailFrom
        return
      }
      if (!res.ok) throw new Error(body?.error ?? m.welcome_mail_setup_failed({ status: res.status }))
      if (!body?.testSentTo) throw new Error(m.welcome_mail_no_test_target())
      mailSentTo = body.testSentTo
      if (isSoundEnabled()) playConnectChime()
    } catch (err) {
      mailError = err instanceof Error ? err.message : String(err)
    } finally {
      mailSaving = false
    }
  }

  async function postProvider<T>(path: string, input: Record<string, unknown>): Promise<T> {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
    const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null
    if (!res.ok || !body) throw new Error(body?.error ?? m.welcome_provider_request_failed({ status: res.status }))
    return body
  }

  /** The own key, first half: reads what the provider offers; the models we know well are filled in. */
  async function connectKey(e: SubmitEvent): Promise<void> {
    e.preventDefault()
    if (keySaving) return
    keySaving = true
    keyError = null
    try {
      const offer = await postProvider<NonNullable<typeof keyOffer>>('/api/onboarding/provider/models', { baseUrl: keyUrl, apiKey: keySecret })
      keyOffer = offer
      for (const slot of OWN_MODEL_SLOTS) keyModels[slot] = offer.suggested[slot] ?? ''
      if (offer.embeddingFixed) keyModels.embedding = offer.embeddingFixed
      pickVoice()
    } catch (err) {
      keyError = err instanceof Error ? err.message : String(err)
    } finally {
      keySaving = false
    }
  }

  /** A voice that fits the chosen speech model: its first listed one, or the usual name where the list has none. */
  function pickVoice(): void {
    keyVoice = keyVoices === null || !keyModels.tts ? '' : (keyVoices[0] ?? 'alloy')
  }

  function pickKeyModel(slot: OwnSlot, model: string): void {
    keyModels[slot] = model
    if (slot === 'tts') pickVoice()
  }

  /** The own key, second half: tries it, saves it with a model for every category and ends the tour. */
  async function saveKeyModels(e: SubmitEvent): Promise<void> {
    e.preventDefault()
    if (keySaving || !keyModelsFilled) return
    keySaving = true
    keyError = null
    try {
      await postProvider('/api/onboarding/provider', { baseUrl: keyUrl, apiKey: keySecret, models: keyModels, voice: keyVoice })
      ownKeyConnected = true
      if (isSoundEnabled()) playConnectChime()
      void complete()
    } catch (err) {
      keyError = err instanceof Error ? err.message : String(err)
    } finally {
      keySaving = false
    }
  }

  function onRootKeydown(e: KeyboardEvent): void {
    if (
      (e.key === 'Enter' || e.key === ' ') &&
      (act === 'boot' || act === 'hello' || act === 'lines')
    ) {
      advanceFromClick()
    }
  }

  onMount(() => {
    openBootSequence()
    const stopWatchingMotion = watchReducedMotion((reduced) => (reducedMotion = reduced))

    // The opening breathes on its own — every callback is guarded to its own act.
    later(() => {
      if (act === 'boot') advanceTo('hello')
    }, bootMs)

    return () => {
      timers.clear()
      stopWatchingMotion()
      cancelSpeak()
    }
  })

  const greeting = $derived(savedName ? m.member_welcome_hello({ name: savedName }) : m.member_welcome_hello_unnamed())
  /** The labels are muted; what is typed is not. */
  const inputClass = 'mt-1 text-foreground'
</script>

<svelte:window onkeydown={onRootKeydown} />

<div
  class="flex w-full flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6"
  data-testid="welcome-wizard"
>
  <!-- The orb: a point of light that breathes. Present through every act; it
       dissolves when the tour hands off to the chat. -->
  <BootOrb />

  <div class="relative w-full max-w-xl" aria-live="polite">
    {#if act === 'boot' || act === 'hello'}
      <BootOpening {act} {greeting} {motion} onadvance={advanceFromClick} />
    {:else if act === 'name'}
      <div class="mx-auto max-w-md" in:fly={{ y: 10 * motion, duration: 700 * motion }}>
        <Heading level={1} class="justify-center text-center text-balance">
          {m.welcome_name_question()}
        </Heading>
        <form
          class="mt-8 flex flex-col items-center gap-4"
          onsubmit={(e) => {
            e.preventDefault()
            void submitName()
          }}
        >
          <Input
            dictation={false}
            bind:value={nameInput}
            type="text"
            aria-label={m.welcome_name_label()}
            autocomplete="given-name"
            maxlength={80}
            class="text-center"
            disabled={savingName}
          />
          <FirstRunContinue type="submit" busy={savingName}>{m.member_welcome_continue()}</FirstRunContinue>
        </form>
        {#if nameError}
          <ErrorNotice
            class="mt-4 items-center text-center leading-relaxed"
            error={nameError}
            attempted="Saving your name in the welcome tour (POST /api/onboarding/name)"
          />
        {/if}
      </div>
    {:else if act === 'lines'}
      <div class="text-center">
        {#key lineIndex}
          <button type="button" class="cursor-pointer text-inherit" onclick={advanceFromClick}>
            <span
              class={lines[lineIndex].quiet
                ? 'block type-body text-balance text-muted-foreground'
                : 'block type-title text-balance'}
              in:fly={{ y: 10 * motion, duration: 700 * motion }}
            >
              {lines[lineIndex].text}
            </span>
          </button>
        {/key}
        <div>
          <FirstRunContinue
            type="button"
            onclick={nextLine}
            data-testid="onboarding-continue"
            class="mt-8"
            busy={completing}
          >
            {isLastLine && lastLineBegins ? m.welcome_begin() : m.member_welcome_continue()}
          </FirstRunContinue>
        </div>
      </div>
    {:else if act === 'domain'}
      <div
        class="mx-auto w-full max-w-md text-center"
        in:fly={{ y: 10 * motion, duration: 700 * motion }}
        data-testid="onboarding-mail-domain"
      >
        {#if !managedMail && !canBuy}
          <!-- A self-hosted box: its own domain, verified through its own Amazon SES (the next act). -->
          <Heading level={1} class="justify-center text-center text-balance">
            {m.welcome_domain_own_heading()}
          </Heading>
          <p class="text-muted-foreground mt-4 text-sm text-balance">
            {m.welcome_domain_own_why()}
          </p>
          <p class="text-muted-foreground mt-3 text-sm text-balance">
            {m.welcome_domain_own_needs()}
          </p>
          <FirstRunContinue
            type="button"
            onclick={haveOwnDomain}
            data-testid="onboarding-have-domain"
            class="mt-8"
          >
            {m.welcome_domain_have_access()}
          </FirstRunContinue>
        {:else if bought}
          <Heading level={1} class="justify-center text-center text-balance">
            {domainHeading()}
          </Heading>
          <div class="mt-8">
            {#key bought.name}
              <DomainProgress
                name={bought.name}
                pollMs={domainPollMs}
                onactive={onBoughtActive}
                onfailed={(e) => (boughtFailed = e)}
              />
            {/key}
          </div>
          {#if boughtFailed}
            <FirstRunContinue
              type="button"
              onclick={() => {
                bought = null
                boughtFailed = null
                domainChoice = 'buy'
              }}
              data-testid="onboarding-domain-retry"
              class="mt-8"
            >
              {m.welcome_domain_choose_another()}
            </FirstRunContinue>
          {:else}
            <FirstRunContinue
              type="button"
              onclick={() => bought && continueWithDomain(bought.name)}
              data-testid="onboarding-continue"
              class="mt-8"
            >
              {m.member_welcome_continue()}
            </FirstRunContinue>
          {/if}
        {:else if domainChoice === 'buy'}
          <Heading level={1} class="justify-center text-center text-balance">
            {m.welcome_domain_find_name()}
          </Heading>
          <div class="mt-8">
            <DomainBuy registrant={setup?.registrant ?? EMPTY_REGISTRANT} onbought={onBought} />
          </div>
        {:else if domainChoice === 'have'}
          <Heading level={1} class="justify-center text-center text-balance">{m.welcome_domain_yours()}</Heading>
          <p class="text-muted-foreground mt-4 text-sm text-balance">
            {m.welcome_domain_enter_hint()}
          </p>
          <div class="mt-8">
            <DomainConnect onconnected={(d) => (connected = d)} />
          </div>
          {#if connected}
            <FirstRunContinue
              type="button"
              onclick={() => connected && continueWithDomain(connected.name)}
              data-testid="onboarding-continue"
              class="mt-8"
            >
              {m.member_welcome_continue()}
            </FirstRunContinue>
          {/if}
        {:else}
          <Heading level={1} class="justify-center text-center text-balance">
            {domainHeading()}
          </Heading>
          <p class="text-muted-foreground mt-4 text-sm text-balance">
            {m.welcome_domain_why()}
          </p>
          <div class="mt-8 flex flex-col items-center gap-3">
            {#if canBuy}
              <FirstRunContinue
                type="button"
                onclick={() => (domainChoice = 'buy')}
                data-testid="onboarding-domain-buy"
                class="w-64"
              >
                {m.welcome_domain_buy()}
              </FirstRunContinue>
            {/if}
            <Button
              variant={canBuy ? 'outline' : 'default'}
              class="w-64"
              onclick={() => (domainChoice = 'have')}
              data-testid="onboarding-have-domain"
            >
              {m.welcome_domain_have()}
            </Button>
          </div>
          {#if domainError}
            <ErrorNotice
              class="mt-4 leading-relaxed"
              error={domainError}
              attempted="Reading the company's domains in the welcome tour (GET /api/domains)"
            />
          {/if}
        {/if}
        {#if !bought && hostedAddress}
          <!-- A hosted box: the free address replaces Skip (plan/hosted-address.md §1). -->
          <div>
            <Button
              variant="link"
              class="mt-3 w-64 text-foreground"
              disabled={hostedSaving}
              onclick={() => void useHostedAddress()}
              data-testid="onboarding-domain-hosted"
            >
              {#if hostedSaving}
                <LoaderCircle class="mx-auto size-4 animate-spin" strokeWidth={1.75} />
              {:else}
                {m.welcome_domain_use_hosted({ domain: hostedAddress.mailDomain })}
              {/if}
            </Button>
          </div>
          {#if hostedError}
            <ErrorNotice
              class="mt-4 leading-relaxed"
              error={hostedError}
              attempted="Using the free address in the welcome tour (POST /api/onboarding/hosted-address)"
            />
          {/if}
        {:else if !bought}
          <div>
            <FirstRunSecondary
              type="button"
              onclick={skipDomain}
              data-testid="onboarding-domain-skip"
              class="mt-8"
            >
              {m.welcome_skip_step()}
            </FirstRunSecondary>
          </div>
        {/if}
      </div>
    {:else if act === 'mail' && (managedMail ? domainName === null : domainSkipped)}
      <div
        class="mx-auto w-full max-w-md text-center"
        in:fly={{ y: 10 * motion, duration: 700 * motion }}
        data-testid="onboarding-mail-no-domain"
      >
        <Heading level={1} class="justify-center text-center text-balance">
          {managedMail ? senderHeading() : mailHeading()}
        </Heading>
        <p class="text-muted-foreground mt-4 text-sm text-balance">
          {canBuy ? m.welcome_mail_needs_domain_buy() : m.welcome_mail_needs_domain_add()}
        </p>
        <FirstRunContinue
          type="button"
          onclick={afterMail}
          data-testid="onboarding-continue"
          class="mt-8"
          busy={completing}
        >
          {m.member_welcome_continue()}
        </FirstRunContinue>
      </div>
    {:else if act === 'mail' && managedMail}
      <div
        class="mx-auto w-full max-w-md"
        in:fly={{ y: 10 * motion, duration: 700 * motion }}
        data-testid="onboarding-mail-managed"
      >
        <Heading level={1} class="justify-center text-center text-balance">
          {senderHeading()}
        </Heading>
        {#if senderSet}
          <p class="mt-8 text-center type-body text-balance" role="status">
            {m.welcome_sender_set({ address: senderSet.address })}
          </p>
          {#if !senderSet.ready}
            <p class="text-muted-foreground mt-3 text-center text-sm text-balance">
              {m.welcome_sender_pending({ domain: domainName ?? '' })}
            </p>
          {/if}
          <div class="text-center">
            <FirstRunContinue
              type="button"
              onclick={afterMail}
              data-testid="onboarding-continue"
              class="mt-8"
              busy={completing}
            >
              {m.member_welcome_continue()}
            </FirstRunContinue>
          </div>
        {:else}
          <p class="text-muted-foreground mt-3 text-center text-sm text-balance">
            {m.welcome_sender_intro()}
          </p>
          <form
            class="mt-8 flex flex-col gap-5"
            onsubmit={(e) => {
              e.preventDefault()
              void submitSender()
            }}
          >
            <label class="text-xs text-muted-foreground">
              {m.welcome_sender_label()}
              <span class="mt-1 flex items-center gap-1">
                <Input
                  dictation={false}
                  bind:value={senderLocal}
                  type="text"
                  required
                  autocomplete="off"
                  spellcheck="false"
                  class="text-foreground"
                  disabled={senderSaving}
                />
                <span class="type-body text-foreground" data-testid="sender-domain"
                  >@{domainName}</span
                >
              </span>
            </label>
            <FirstRunContinue type="submit" class="mt-2" busy={senderSaving}>
              {m.welcome_sender_use()}
            </FirstRunContinue>
          </form>
          {#if senderError}
            <ErrorNotice
              class="mt-4 items-center text-center leading-relaxed"
              error={senderError}
              attempted="Saving the sender address in the welcome tour (POST /api/onboarding/sender)"
            />
          {/if}
        {/if}
      </div>
    {:else if act === 'mail'}
      <div
        class="mx-auto w-full max-w-md"
        in:fly={{ y: 10 * motion, duration: 700 * motion }}
        data-testid="onboarding-mail"
      >
        <Heading level={1} class="justify-center text-center text-balance">
          {mailHeading()}
        </Heading>
        {#if mailSentTo}
          <p class="mt-8 text-center type-body text-balance" role="status">
            {m.welcome_mail_test_sent({ to: mailSentTo })}
          </p>
          <div class="text-center">
            <FirstRunContinue
              type="button"
              onclick={afterMail}
              data-testid="onboarding-continue"
              class="mt-8"
              busy={completing}
            >
              {m.member_welcome_continue()}
            </FirstRunContinue>
          </div>
        {:else}
          <p class="text-muted-foreground mt-3 text-center text-sm text-balance">
            {m.welcome_mail_ses_intro()}
          </p>
          <ol class="text-muted-foreground mt-4 list-decimal space-y-1 pl-5 text-sm">
            <li>{m.welcome_mail_step_account()}</li>
            <li>
              {m.welcome_mail_step_open()}
              <a
                href="https://console.aws.amazon.com/ses/"
                target="_blank"
                rel="noopener noreferrer"
                class="text-foreground underline underline-offset-4">{m.welcome_mail_step_open_link()}</a
              >.
            </li>
            <li>
              {m.welcome_mail_step_identity()}
            </li>
            <li>
              {m.welcome_mail_step_key()}
              <a
                href="https://console.aws.amazon.com/iam/home#/users/create"
                target="_blank"
                rel="noopener noreferrer"
                class="text-foreground underline underline-offset-4">{m.welcome_mail_step_key_link()}</a
              >:
              <ol class="mt-1 list-[lower-alpha] space-y-0.5 pl-5">
                <li>{m.welcome_mail_step_key_name()}</li>
                <li>
                  {m.welcome_mail_step_key_policy()}
                </li>
                <li>
                  {m.welcome_mail_step_key_create()}
                </li>
                <li>{m.welcome_mail_step_key_copy()}</li>
              </ol>
            </li>
            <li>{m.welcome_mail_step_region()}</li>
          </ol>
          <form
            class="mt-8 flex flex-col gap-5"
            onsubmit={(e) => {
              e.preventDefault()
              void submitMail()
            }}
          >
            <label class="text-xs text-muted-foreground">
              {m.welcome_mail_region()}
              <NativeSelect bind:value={mailRegion} containerClass="mt-1 w-full" disabled={mailSaving}>
                {#each sesRegions() as region (region.id)}
                  <option value={region.id}>{region.label}</option>
                {/each}
              </NativeSelect>
            </label>
            <label class="text-xs text-muted-foreground">
              {m.welcome_mail_access_key_id()}
              <Input
                dictation={false}
                bind:value={mailAccessKeyId}
                type="text"
                required
                autocomplete="off"
                class={inputClass}
                disabled={mailSaving}
              />
            </label>
            <label class="text-xs text-muted-foreground">
              {m.welcome_mail_secret_key()}
              <Input
                dictation={false}
                bind:value={mailSecretAccessKey}
                type="password"
                required
                autocomplete="off"
                class={inputClass}
                disabled={mailSaving}
              />
            </label>
            <label class="text-xs text-muted-foreground">
              {m.welcome_mail_from()}
              <Input
                dictation={false}
                bind:value={mailFrom}
                type="email"
                required
                placeholder={m.welcome_mail_from_placeholder()}
                class={inputClass}
                disabled={mailSaving}
              />
            </label>
            {#if mailVerifyAddress}
              <p class="text-center text-sm leading-relaxed text-balance" role="status">
                {m.welcome_mail_verify_sent({ address: mailVerifyAddress })}
              </p>
            {/if}
            <FirstRunContinue type="submit" class="mt-2" busy={mailSaving}>
              {#if mailVerifyAddress}
                {m.welcome_mail_try_again()}
              {:else}
                {m.welcome_mail_send_test()}
              {/if}
            </FirstRunContinue>
          </form>
          {#if mailError}
            <ErrorNotice
              class="mt-4 items-center text-center leading-relaxed"
              error={mailError}
              attempted="Setting up company email with Amazon SES in the welcome tour (POST /api/onboarding/mail)"
            />
          {/if}
        {/if}
      </div>
    {:else if act === 'credit'}
      <div class="mx-auto w-full max-w-md text-center" in:fly={{ y: 10 * motion, duration: 700 * motion }} data-testid="onboarding-credit">
        <Heading level={1} class="justify-center text-center text-balance">{boughtCredit ? m.welcome_credit_ready() : m.welcome_credit_heading()}</Heading>
        {#if boughtCredit}
          <p class="mt-4 text-sm text-balance text-muted-foreground" role="status">{m.ai_credit_thanks()}</p>
          <FirstRunContinue type="button" onclick={afterMail} data-testid="onboarding-continue" class="mt-8" busy={completing}>{m.member_welcome_continue()}</FirstRunContinue>
        {:else if aiCredit}
          <p class="mt-4 text-sm text-balance text-muted-foreground">{m.welcome_credit_what()}</p>
          <p class="mt-3 text-sm text-balance text-muted-foreground">{m.welcome_credit_cost()}</p>
          <div class="mt-8">
            <AiCreditBuy
              credit={aiCredit}
              onbought={(c) => {
                boughtCredit = c
                if (isSoundEnabled()) playConnectChime()
              }}
            />
          </div>
          <Button variant="outline" class="mt-4 min-w-64" onclick={afterMail} disabled={completing} data-testid="onboarding-credit-later">{m.welcome_credit_later()}</Button>
          <p class="mt-3 text-xs text-balance text-muted-foreground">{m.welcome_credit_later_note()}</p>
          {#if byokUiEnabled}
            <div>
              <FirstRunSecondary type="button" class="mt-6" onclick={() => advanceTo('key')} disabled={completing} data-testid="onboarding-credit-own-key">{m.welcome_credit_own_key()}</FirstRunSecondary>
            </div>
          {/if}
        {/if}
      </div>
    {:else if act === 'key'}
      <div class="mx-auto w-full max-w-md text-center" in:fly={{ y: 10 * motion, duration: 700 * motion }} data-testid="onboarding-key">
        <Heading level={1} class="justify-center text-center text-balance">{keyOffer ? m.welcome_provider_models_title() : keyHeading()}</Heading>
        <p class="mt-4 text-sm text-balance text-muted-foreground">{keyOffer ? m.welcome_provider_models_intro() : m.welcome_provider_intro()}</p>
        {#if keyOffer}
          {@const offer = keyOffer}
          <form class="mt-8 flex flex-col gap-5 text-left" onsubmit={saveKeyModels} data-testid="onboarding-key-models">
            {#each OWN_MODEL_SLOTS as slot (slot)}
              <div class="flex flex-col gap-1.5">
                <Label for="key-model-{slot}">{SLOT_TEXT[slot].label()}</Label>
                <p class="text-xs text-muted-foreground">{SLOT_TEXT[slot].hint()}</p>
                <ModelPicker
                  id="key-model-{slot}"
                  options={modelsForSlot(offer.models, slot).map((o) => o.id)}
                  recommended={offer.suggested[slot] ? [offer.suggested[slot]] : []}
                  value={keyModels[slot]}
                  placeholder={m.settings_llm_model_none()}
                  disabled={keySaving || (slot === 'embedding' && offer.embeddingFixed !== null)}
                  onpick={(model) => pickKeyModel(slot, model)}
                />
              </div>
            {/each}
            {#if keyModels.tts && keyVoices}
              <div class="flex flex-col gap-1.5">
                <Label for="key-voice">{m.settings_llm_voice()}</Label>
                <p class="text-xs text-muted-foreground">{m.settings_llm_voice_hint()}</p>
                <ModelPicker
                  id="key-voice"
                  options={keyVoices}
                  value={keyVoice}
                  placeholder={m.settings_llm_voice_none()}
                  disabled={keySaving}
                  onpick={(voice) => (keyVoice = voice)}
                />
              </div>
            {/if}
            <FirstRunContinue type="submit" class="mt-2" busy={keySaving || completing} disabled={!keyModelsFilled}>{m.welcome_provider_connect()}</FirstRunContinue>
          </form>
          <FirstRunSecondary type="button" class="mt-4" onclick={() => ((keyOffer = null), (keyError = null))} disabled={keySaving || completing}>{m.welcome_provider_change_key()}</FirstRunSecondary>
        {:else}
        <form class="mt-8 flex flex-col gap-5 text-left" onsubmit={connectKey}>
          <label class="text-xs text-muted-foreground">
            {m.welcome_provider_base_url()}
            <Input bind:value={keyUrl} type="url" required placeholder="https://api.opper.ai/v3/compat" class={inputClass} disabled={keySaving} />
          </label>
          <label class="text-xs text-muted-foreground">
            {m.welcome_provider_api_key()}
            <Input bind:value={keySecret} type="password" required autocomplete="off" class={inputClass} disabled={keySaving} />
          </label>
          <FirstRunContinue type="submit" class="mt-2" busy={keySaving}>{m.welcome_provider_continue()}</FirstRunContinue>
        </form>
        <p class="mt-3 text-xs text-balance text-muted-foreground">{m.welcome_provider_verified_hint()}</p>
        {/if}
        {#if keyError}
          <ErrorNotice
            class="mt-4 items-center text-center leading-relaxed"
            error={keyError}
            attempted="Connecting the company's own AI key in the welcome tour (POST /api/onboarding/provider)"
          />
        {/if}
      </div>
    {/if}
  </div>

  {#if error}
    <ErrorNotice
      class="mt-6 items-center text-center leading-relaxed"
      {error}
      attempted="Finishing the welcome tour (POST /api/onboarding/welcome)"
    />
  {/if}

  <div class="mt-12 flex items-center gap-6">
    {#if act !== 'boot' && act !== 'hello' && (history.length > 0 || (act === 'lines' && lineIndex > 0))}
      <FirstRunSecondary type="button" onclick={goBack} data-testid="onboarding-back">
        ← {m.welcome_back()}
      </FirstRunSecondary>
    {/if}
    <FirstRunSecondary
      type="button"
      onclick={() => void complete()}
      data-testid="skip-onboarding"
      busy={completing}
    >
      {m.welcome_skip_for_now()}
    </FirstRunSecondary>
  </div>
</div>
