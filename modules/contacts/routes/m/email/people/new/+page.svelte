<script lang="ts">
  import type { load, actions } from './+page.server'
  import { resolve } from '$app/paths'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import type { PageProps } from '$lib/module-kit/types'
  import { docTitle } from '$lib/shell/title'
  import ContactForm from '../../../../../ui/contact-form.svelte'

  /** /m/email/people/new: add a person you know. */
  let { data, form }: PageProps<typeof load, typeof actions> = $props()
</script>

<svelte:head><title>{docTitle('Add a contact', 'Contacts')}</title></svelte:head>

<a class="text-sm text-muted-foreground hover:text-foreground" href={resolve('/m/email/people')}
  >← All contacts</a
>
<div class="mt-3">
  <SectionHeader
    title="Add a contact"
    description="Only the name is needed — type it in, or tell me about them and the AI fills in the form for you to check. Who sees it starts at your default for new contacts."
  />
</div>
<div class="mt-6">
  <ContactForm
    suggestedTags={data.tags}
    submitLabel="Add contact"
    newVisibility={data.visibility}
    describeOpen
    error={form && 'error' in form ? form.error : null}
    agent={shownErrorOf(form)?.agent ?? null}
  />
</div>
