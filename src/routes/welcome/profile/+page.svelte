<script lang="ts">
  import type { PageData } from './$types'
  import PublicFrame from '$lib/components/page/public-frame.svelte'
  import ProfileEditor from '$lib/components/profile-editor.svelte'
  import * as Card from '$lib/components/ui/card'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'

  /**
   * The profile step (P-5): first name, last name and a picture before
   * anything else — the name and face everyone in the company sees next to
   * your messages and files. Then on to where you were going.
   */
  let { data }: { data: PageData } = $props()

  const company = $derived(data.companyName ?? m.welcome_profile_your_company())

  function continueOn() {
    // A full load: the next page's loads (and the shell) see the finished profile.
    window.location.assign(data.next)
  }
</script>

<svelte:head>
  <title>{docTitle(m.welcome_profile_doc_title())}</title>
</svelte:head>

<PublicFrame title={m.welcome_profile_title()} subtitle={m.welcome_profile_subtitle({ company })}>
  <Card.Root class="border border-border shadow-none">
    <Card.Content data-testid="profile-step">
      <ProfileEditor profile={data.profile} submitLabel={m.member_welcome_continue()} requireComplete onsaved={continueOn} />
    </Card.Content>
  </Card.Root>
  <p class="mt-4 text-center text-xs text-muted-foreground">
    {m.welcome_profile_signed_in_as()}
    <span class="font-medium text-foreground">{data.profile.email}</span>{m.welcome_profile_change_later()}
  </p>
</PublicFrame>
