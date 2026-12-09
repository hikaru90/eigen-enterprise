<script lang="ts">
  import type { ClosureToastView } from './closure-toast-batch'
  import type { ClosureToasts } from './closure-toasts.svelte'
  import X from '@lucide/svelte/icons/x'
  import { Button } from '$lib/components/ui/button'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The task-closure toast (plan/phase-projects-gtd.md "Delivery of toasts"): mounted once in the
   * nucleus layout, bottom left (the incoming-call card owns bottom right). One close: who and what
   * (a private one without its title) with Applaud; several: who and how many with See.
   */
  let { toasts }: { toasts: ClosureToasts } = $props()

  const toast = $derived(toasts.toast)

  function text(t: ClosureToastView): string {
    if (t.kind === 'single')
      return t.closure.title
        ? m.task_closure_toast_shared({ name: t.closure.who.name, title: t.closure.title })
        : m.task_closure_toast_private({ name: t.closure.who.name })
    if (t.others === 0) return m.task_closure_toast_many_one({ name: t.who.name, count: t.tasks })
    if (t.others === 1) return m.task_closure_toast_many_other({ name: t.who.name, count: t.tasks })
    return m.task_closure_toast_many_others({ name: t.who.name, others: t.others, count: t.tasks })
  }
</script>

{#if toast}
  {@const who = toast.kind === 'single' ? toast.closure.who : toast.who}
  <div
    class="pointer-events-none fixed bottom-0 left-0 z-[65] flex w-full max-w-sm p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-5"
  >
    <div
      class="pointer-events-auto flex w-full items-start gap-3 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg"
      role="status"
      data-testid="task-closure-toast"
    >
      <UserAvatar name={who.name} image={who.picture} size="md" />
      <div class="min-w-0 flex-1">
        <p class="text-sm break-words">{text(toast)}</p>
        <div class="mt-2 flex items-center gap-2">
          {#if toast.kind === 'single'}
            <Button
              size="sm"
              variant={toasts.applauded ? 'secondary' : 'default'}
              disabled={toasts.saving || toasts.applauded}
              onclick={() => toasts.applaud()}
              data-testid="task-closure-toast-applaud"
            >
              {toasts.applauded ? m.task_closure_toast_applauded() : m.task_closure_toast_applaud()}
            </Button>
          {:else}
            <Button size="sm" variant="secondary" href="/m/memory/projects" onclick={() => toasts.dismiss()}>
              {m.task_closure_toast_see()}
            </Button>
          {/if}
        </div>
        {#if toasts.error}
          <p class="mt-2 text-xs text-destructive" role="alert">{toasts.error}</p>
        {/if}
      </div>
      <button
        type="button"
        class="rounded p-1 text-muted-foreground hover:text-foreground"
        aria-label={m.task_closure_toast_dismiss()}
        onclick={() => toasts.dismiss()}
      >
        <X class="size-4" />
      </button>
    </div>
  </div>
{/if}
