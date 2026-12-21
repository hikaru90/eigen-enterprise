<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  /**
   * "Who can see this?" — the Drive's real visibility rules, stated where people
   * first land (My drive). Mirrors modules/drive/service.ts + access-port.ts:
   * new items are visible to their creator plus the company owner and admins;
   * sharing adds people, groups or the whole company at view/edit/manage, and a
   * folder's grants cover what is inside it; the agent acts with admin rights.
   * There is no item hidden from the owner and admins. Shown on demand in the
   * Drive's "?" popover next to its title (Contribute 19fc700d, b732961f).
   */
  import { m } from '$lib/paraglide/messages.js'
</script>

<section aria-labelledby="drive-privacy-title" class="space-y-1.5" data-testid="drive-privacy-note">
  <Heading level={3} as="h2" id="drive-privacy-title">{m.drive_privacy_title()}</Heading>
  <ul class="list-disc space-y-1 pl-4">
    <li>{m.drive_privacy_private_until_shared()}</li>
    <li>{m.drive_privacy_share_levels()}</li>
    <li>{m.drive_privacy_agent_reads()}</li>
    <li>{m.drive_privacy_no_hidden()}</li>
  </ul>
</section>
