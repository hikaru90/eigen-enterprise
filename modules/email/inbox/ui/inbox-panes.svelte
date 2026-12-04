<script lang="ts">
  import type { Snippet } from 'svelte'
  import PanelLeftClose from '@lucide/svelte/icons/panel-left-close'
  import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open'
  import { onMount } from 'svelte'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The inbox's three panes (wish: "Ich kann die Navi links nicht einklappen,
   * oder den Bereich in der Mitte"): folders, mail list, open mail. The folder
   * nav and the mail list each fold away and back, so the open mail can take
   * the full width; the choice is this viewer's own and stays in their browser.
   * On phones one pane shows at a time already (the list gives way to an open
   * mail, folders are a picker), so the toggles are for wider screens.
   */
  let {
    readerOpen,
    nav,
    header,
    list,
    mail,
    after,
    storageKey = 'ee.email.inbox.panes',
  }: {
    /** A mail is open (the list can only fold away beside one). */
    readerOpen: boolean
    nav: Snippet
    header: Snippet
    list: Snippet
    mail: Snippet
    after?: Snippet
    storageKey?: string
  } = $props()

  let navHidden = $state(false)
  let listHidden = $state(false)
  const listFolded = $derived(listHidden && readerOpen)

  onMount(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as {
        nav?: unknown
        list?: unknown
      } | null
      navHidden = saved?.nav === true
      listHidden = saved?.list === true
    } catch {
      // No storage (private window, blocked site data): the panes start open.
    }
  })

  function remember() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ nav: navHidden, list: listHidden }))
    } catch {
      // Not remembered without storage; the toggle still works on this page.
    }
  }
  function toggleNav() {
    navHidden = !navHidden
    remember()
  }
  function toggleList() {
    listHidden = !listHidden
    remember()
  }
</script>

<div
  class="grid gap-4 {navHidden ? '' : 'lg:grid-cols-[12.5rem_minmax(0,1fr)]'}"
  data-testid="inbox-panes"
  data-nav={navHidden ? 'hidden' : 'shown'}
  data-list={listFolded ? 'hidden' : 'shown'}
>
  {#if !navHidden}
    <aside
      class="hidden flex-col gap-4 lg:flex"
      aria-label={m.email_inbox_mailbox()}
      data-testid="inbox-nav"
    >
      {@render nav()}
    </aside>
  {/if}

  <div class="flex min-w-0 flex-col gap-3">
    {@render header()}

    <div class="hidden items-center gap-1 md:flex">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        class="hidden lg:inline-flex"
        aria-pressed={navHidden}
        onclick={toggleNav}
        data-testid="inbox-toggle-nav"
        >{#if navHidden}<PanelLeftOpen
            aria-hidden="true"
          />{m.email_inbox_show_folders()}{:else}<PanelLeftClose
            aria-hidden="true"
          />{m.email_inbox_hide_folders()}{/if}</Button
      >
      {#if readerOpen}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={listHidden}
          onclick={toggleList}
          data-testid="inbox-toggle-list"
          >{#if listHidden}<PanelLeftOpen
              aria-hidden="true"
            />{m.email_inbox_show_list()}{:else}<PanelLeftClose
              aria-hidden="true"
            />{m.email_inbox_hide_list()}{/if}</Button
        >
      {/if}
    </div>

    <div
      class="grid min-h-[28rem] overflow-hidden rounded-lg border border-border {listFolded
        ? ''
        : 'md:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]'}"
    >
      {#if !listFolded}
        <div
          class="min-w-0 border-border md:border-r {readerOpen ? 'hidden md:block' : ''}"
          data-testid="inbox-list-pane"
        >
          {@render list()}
        </div>
      {/if}
      <div
        class="min-w-0 {readerOpen ? '' : 'hidden md:flex md:items-center md:justify-center'}"
        data-testid="inbox-reader-pane"
      >
        {@render mail()}
      </div>
    </div>
    {@render after?.()}
  </div>
</div>
