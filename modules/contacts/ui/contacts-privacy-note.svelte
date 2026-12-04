<script lang="ts">
  import InfoPopover from '$lib/components/ui/info-popover.svelte'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * "Who can see your contacts?" — the real rules (modules/contacts/service.ts),
   * behind a "?" next to the Contacts heading (Contribute 09c6fc11): a new
   * contact starts as your default (private unless you or the company chose
   * the whole team), sharing with the whole team / people / groups (Contribute
   * 9d28020a), many at once, and what the agent sees.
   */
</script>

<InfoPopover label={m.contacts_privacy_label()} testid="contacts-privacy">
  <ul class="list-disc space-y-1 pl-5">
    <li>
      {m.contacts_privacy_default()}
    </li>
    <li>
      {m.contacts_privacy_share()}
    </li>
    <li>
      {m.contacts_privacy_bulk()}
    </li>
    <li>
      {m.contacts_privacy_agent()}
    </li>
  </ul>
</InfoPopover>
