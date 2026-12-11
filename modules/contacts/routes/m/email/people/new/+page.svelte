<script lang="ts">
  import type { load, actions } from './+page.server'
  import { resolve, SectionHeader, shownErrorOf, docTitle } from 'eigen-sdk/official/ui'
  import type { PageProps } from 'eigen-sdk/official/ui/types'
  import { m } from '../../../../../ui/m'
  import ContactForm from '../../../../../ui/contact-form.svelte'

  /** /m/email/people/new: add a person you know. */
  let { data, form }: PageProps<typeof load, typeof actions> = $props()
</script>

<svelte:head><title>{docTitle(m.contacts_add_a_contact(), m.contacts_title())}</title></svelte:head>

<a class="text-sm text-muted-foreground hover:text-foreground" href={resolve('/m/email/people')}
  >{m.contacts_back_to_all()}</a
>
<div class="mt-3">
  <SectionHeader
    title={m.contacts_add_a_contact()}
    description={m.contacts_new_description()}
  />
</div>
<div class="mt-6">
  <ContactForm
    suggestedTags={data.tags}
    submitLabel={m.contacts_add_contact()}
    newVisibility={data.visibility}
    describeOpen
    error={form && 'error' in form ? form.error : null}
    agent={shownErrorOf(form)?.agent ?? null}
  />
</div>
