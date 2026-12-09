<script lang="ts">
  import type { Snippet } from 'svelte'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The inbox layout (wish 1af6fc32: "hide folders / hide mail list is
   * unintuitive"): a fixed folder rail on the left, always there on desktop
   * (on phones it is the place picker in the header), and one main area that
   * shows either the mail list at full width or, once a mail is open (URL
   * `?m=<id>`), that mail at full width with a Back link. Browser back closes
   * the mail because the open mail is URL state. Nothing folds; no toggles.
   */
  let {
    readerOpen,
    nav,
    header,
    list,
    mail,
    after,
  }: {
    /** A mail is open: it takes the list's place. */
    readerOpen: boolean
    nav: Snippet
    header: Snippet
    list: Snippet
    mail: Snippet
    after?: Snippet
  } = $props()
</script>

<div
  class="grid gap-4 lg:grid-cols-[12.5rem_minmax(0,1fr)]"
  data-testid="inbox-panes"
  data-view={readerOpen ? 'mail' : 'list'}
>
  <aside
    class="hidden flex-col gap-4 lg:sticky lg:top-4 lg:flex lg:self-start"
    aria-label={m.email_inbox_mailbox()}
    data-testid="inbox-nav"
  >
    {@render nav()}
  </aside>

  <div class="flex min-w-0 flex-col gap-3">
    {@render header()}

    <div class="min-h-[28rem] min-w-0 overflow-hidden rounded-lg border border-border">
      {#if readerOpen}
        <div class="min-w-0" data-testid="inbox-reader-pane">
          {@render mail()}
        </div>
      {:else}
        <div class="min-w-0" data-testid="inbox-list-pane">
          {@render list()}
        </div>
      {/if}
    </div>
    {@render after?.()}
  </div>
</div>
