<script lang="ts">
  import { Archive, Bell, CalendarDays, ChevronDown, Inbox, Mail, Palette, Plus, Search, Settings, Trash2, Users } from '@lucide/svelte'
  import { docTitle } from '$lib/shell/title'
  import * as AlertDialog from '$lib/components/ui/alert-dialog'
  import * as Alert from '$lib/components/ui/alert'
  import { Badge } from '$lib/components/ui/badge'
  import * as Breadcrumb from '$lib/components/ui/breadcrumb'
  import { Button } from '$lib/components/ui/button'
  import * as ButtonGroup from '$lib/components/ui/button-group'
  import * as Card from '$lib/components/ui/card'
  import { Checkbox } from '$lib/components/ui/checkbox'
  import * as Dialog from '$lib/components/ui/dialog'
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu'
  import * as Empty from '$lib/components/ui/empty'
  import * as Field from '$lib/components/ui/field'
  import { Input } from '$lib/components/ui/input'
  import * as Item from '$lib/components/ui/item'
  import { Kbd } from '$lib/components/ui/kbd'
  import { Label } from '$lib/components/ui/label'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import * as Popover from '$lib/components/ui/popover'
  import * as RadioGroup from '$lib/components/ui/radio-group'
  import { SearchField } from '$lib/components/ui/search-field'
  import * as Select from '$lib/components/ui/select'
  import { Separator } from '$lib/components/ui/separator'
  import { Skeleton } from '$lib/components/ui/skeleton'
  import { Spinner } from '$lib/components/ui/spinner'
  import { Switch } from '$lib/components/ui/switch'
  import * as Table from '$lib/components/ui/table'
  import { Textarea } from '$lib/components/ui/textarea'
  import { Toggle } from '$lib/components/ui/toggle'
  import * as ToggleGroup from '$lib/components/ui/toggle-group'
  import * as Tooltip from '$lib/components/ui/tooltip'
  import { Heading, Text } from '$lib/components/ui/typography'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import StatusPill from '$lib/components/page/status-pill.svelte'
  import UserAvatar from '$lib/components/user-avatar.svelte'

  /**
   * The kit gallery (owner 2026-12-22: "show me every component we use in the app" at desktop, laptop, iPad and
   * iPhone SE): every kit part in the variants the app uses, plus the compositions that break first on a phone
   * (a title row with three actions, a toolbar, list rows with long text). Made-up sample content, not company
   * data, so it is outside the translation scan (src/lib/i18n/translated-scope.ts). Not in the nav; /kit.
   */
  let scope = $state('mine')
  let view = $state('week')
  let days = $state('work')
  let segment = $state('todo')
  let theme = $state('light')
  let mailbox = $state('alex')
  let weekdays = $state(['mo', 'we'])
  let radio = $state('daily')
  let on = $state(true)
  let checked = $state(true)
  let search = $state('')
  let dialogOpen = $state(false)
  let alertOpen = $state(false)

  const rows = [
    { from: 'netcup GmbH', subject: 'Your invoice for December 2026 is ready — server ee-one, 4 vCPU, 8 GB', tag: 'To do', when: '21 Dec' },
    { from: 'Ony Yan', subject: 'Re: Krowdbase listing — they want a short description and a logo', tag: 'Reply', when: '20 Dec' },
    { from: 'A very long sender name that does not fit anywhere at all', subject: 'Short', tag: 'FYI', when: '19 Dec' },
  ]
</script>

<svelte:head>
  <title>{docTitle('Kit')}</title>
</svelte:head>

{#snippet section(title: string, note: string, body: import('svelte').Snippet)}
  <section class="flex min-w-0 flex-col gap-3 border-t border-border pt-6" data-kit-section={title}>
    <div class="flex min-w-0 flex-col gap-0.5">
      <Heading level={2}>{title}</Heading>
      <Text size="small" tone="muted">{note}</Text>
    </div>
    {@render body()}
  </section>
{/snippet}

<PageFrame testid="kit">
  <PageHeader
    title="Calendar"
    part="calendar"
    status={{ label: 'Off', on: false }}
    tabs={[
      { id: 'apps', label: 'Apps', href: '/kit' },
      { id: 'site', label: 'Site', href: '/kit#site' },
      { id: 'settings', label: 'Settings', href: '/kit#settings' },
    ]}
    current="apps"
  >
    {#snippet actions()}
      <Button><Plus />New event</Button>
      <Button variant="outline" size="icon" aria-label="Settings"><Settings /></Button>
    {/snippet}
  </PageHeader>

  <div class="mt-6 flex min-w-0 flex-col gap-8 pb-16">
    {#snippet compositions()}
      <div class="flex min-w-0 flex-col gap-4">
        <!-- Calendar toolbar -->
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <Button variant="outline">Today</Button>
          <ButtonGroup.Root>
            <Button variant="outline" size="icon" aria-label="Previous">‹</Button>
            <Button variant="outline" size="icon" aria-label="Next">›</Button>
          </ButtonGroup.Root>
          <Heading level={3}>21 – 25 December 2026</Heading>
          <Badge variant="muted">Week 52</Badge>
        </div>
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <Button variant="outline"><Users />Availability</Button>
          <PillTabs
            role="group"
            label="Days the week shows"
            tabs={[
              { id: 'work', label: 'Work week' },
              { id: 'full', label: 'Full week' },
            ]}
            current={days}
            onselect={(id) => (days = id)}
          />
          <PillTabs
            role="group"
            label="Calendar view"
            tabs={[
              { id: 'day', label: 'Day' },
              { id: 'week', label: 'Week' },
              { id: 'month', label: 'Month' },
            ]}
            current={view}
            onselect={(id) => (view = id)}
          />
        </div>
        <!-- Email toolbar -->
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <Select.Root type="single" bind:value={mailbox}>
            <Select.Trigger class="min-w-0 max-w-full" aria-label="Mailbox">alex@eigenenterprise.app</Select.Trigger>
            <Select.Content>
              <Select.Item value="alex">alex@eigenenterprise.app</Select.Item>
              <Select.Item value="team">team@eigenenterprise.app</Select.Item>
            </Select.Content>
          </Select.Root>
          <Button class="ml-auto"><Mail />New mail</Button>
        </div>
        <div class="flex min-w-0 items-center gap-2">
          <SearchField bind:value={search} placeholder="Search Inbox" containerClass="min-w-0 flex-1" />
          <Button variant="outline">Search</Button>
        </div>
        <!-- Mail list -->
        <div class="flex min-w-0 flex-col rounded-xl border border-border">
          <div class="flex min-w-0 items-center gap-2 border-b border-border p-2">
            <Checkbox aria-label="Select all" />
            <PillTabs
              role="group"
              label="Filter"
              tabs={[
                { id: 'all', label: 'All' },
                { id: 'unread', label: 'Unread', count: 3 },
                { id: 'att', label: 'Attachments' },
              ]}
              current="all"
              onselect={() => {}}
            />
            <Button variant="ghost" size="xs" class="ml-auto">Newest first</Button>
          </div>
          {#each rows as r (r.from)}
            <div class="flex min-w-0 items-center gap-3 border-b border-border px-3 py-2 last:border-b-0">
              <Checkbox aria-label="Select" />
              <div class="flex min-w-0 flex-1 flex-col">
                <div class="flex min-w-0 items-center gap-2">
                  <Text truncate class="font-medium">{r.from}</Text>
                  <Badge variant="outline">{r.tag}</Badge>
                  <Text size="small" tone="muted" class="ml-auto shrink-0">{r.when}</Text>
                </div>
                <Text size="small" tone="muted" truncate>{r.subject}</Text>
              </div>
            </div>
          {/each}
        </div>
        <!-- Sidebar list (Messages) -->
        <div class="flex w-full max-w-[300px] min-w-0 flex-col gap-px rounded-xl border border-border p-3">
          <SectionHeader title="Channels" />
          <Button variant="ghost" class="w-full min-w-0 justify-start"># <span class="min-w-0 flex-1 truncate">general</span></Button>
          <Button variant="default" class="w-full min-w-0 justify-start"># <span class="min-w-0 flex-1 truncate">marketing</span><Badge variant="secondary">4</Badge></Button>
          <Button variant="ghost" class="w-full min-w-0 justify-start"
            ><UserAvatar name="Ony Yan" size="sm" /><span class="min-w-0 flex-1 truncate">Ony Yan</span></Button
          >
        </div>
      </div>
    {/snippet}
    {@render section('Compositions', 'Title row with three actions, toolbars, list rows and a sidebar list — the shapes that break first on a phone.', compositions)}

    {#snippet typography()}
      <div class="flex min-w-0 flex-col gap-2">
        <Heading level={1}>Heading 1 · the page title</Heading>
        <Heading level={2}>Heading 2 · a section</Heading>
        <Heading level={3}>Heading 3 · a card title</Heading>
        <Text size="display">1,284</Text>
        <Text>Body text — the default size for everything people read in a row or a card.</Text>
        <Text size="small" tone="muted">Small muted text — descriptions, timestamps, hints.</Text>
        <Text size="mono">mono · v0.6.16 · 4f3a9c2</Text>
        <div class="flex flex-wrap items-center gap-3">
          <Text tone="destructive">Destructive</Text><Text tone="success">Success</Text><Kbd>⌘</Kbd><Kbd>K</Kbd>
        </div>
      </div>
    {/snippet}
    {@render section('Heading · Text · Kbd', 'Typography (109 imports).', typography)}

    {#snippet buttons()}
      <div class="flex min-w-0 flex-col gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <Button>Default</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="accent">Make a wish</Button>
          <Button variant="destructive"><Trash2 />Delete</Button>
          <Button variant="link">Link</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <Button size="xs">Extra small</Button>
          <Button size="xs" variant="outline"><Plus />Add</Button>
          <Button size="icon" variant="outline" aria-label="Bell"><Bell /></Button>
          <Button size="icon-xs" variant="ghost" aria-label="Add"><Plus /></Button>
          <Button variant="outline">Choose<ChevronDown data-icon="inline-end" /></Button>
        </div>
        <Button class="w-full">Full width — Go to Setup › Account</Button>
        <ButtonGroup.Root>
          <Button variant="outline">Day</Button>
          <Button variant="outline">Week</Button>
          <Button variant="outline">Month</Button>
        </ButtonGroup.Root>
      </div>
    {/snippet}
    {@render section('Button · ButtonGroup', 'Button (180+ imports): default 32px, xs 24px, icon and icon-xs.', buttons)}

    {#snippet badges()}
      <div class="flex flex-wrap items-center gap-2">
        <Badge>Default</Badge>
        <Badge variant="secondary">Secondary</Badge>
        <Badge variant="muted">Week 52</Badge>
        <Badge variant="outline">To do</Badge>
        <Badge variant="destructive">Failed</Badge>
        <StatusPill label="Active" on={true} />
        <StatusPill label="Off" on={false} />
      </div>
    {/snippet}
    {@render section('Badge · StatusPill', 'One 24px chip; status with its dot.', badges)}

    {#snippet tabs()}
      <div class="flex min-w-0 flex-col gap-3">
        <PillTabs label="Email" tabs={[{ id: 'mailbox', label: 'Mailbox', icon: Inbox, href: '/kit' }, { id: 'studio', label: 'Studio', icon: Palette, href: '/kit#studio' }]} current="mailbox" />
        <PillTabs
          role="group"
          label="Scope"
          tabs={[
            { id: 'mine', label: 'Personal mail' },
            { id: 'contacts', label: 'Contacts' },
            { id: 'boxes', label: 'Mailboxes' },
          ]}
          current={scope}
          onselect={(id) => (scope = id)}
        />
        <PillTabs
          role="tablist"
          label="Timeline"
          fill
          tabs={[
            { id: 'todo', label: 'To do', count: 12 },
            { id: 'over', label: 'Overdue', count: 3, countTone: 'destructive' },
            { id: 'done', label: 'Done', count: 48 },
          ]}
          current={segment}
          onselect={(id) => (segment = id)}
        />
        <PillTabs
          role="group"
          label="Many tabs"
          tabs={[
            { id: 'a', label: 'Overview' },
            { id: 'b', label: 'Campaigns' },
            { id: 'c', label: 'Templates' },
            { id: 'd', label: 'Lists' },
            { id: 'e', label: 'Analytics' },
            { id: 'f', label: 'Settings' },
          ]}
          current="a"
          onselect={() => {}}
        />
        <PillTabs
          role="radiogroup"
          label="Theme"
          iconOnly
          tabs={[
            { id: 'light', label: 'Light', icon: Settings },
            { id: 'dark', label: 'Dark', icon: Bell },
            { id: 'auto', label: 'System', icon: CalendarDays },
          ]}
          current={theme}
          onselect={(id) => (theme = id)}
        />
      </div>
    {/snippet}
    {@render section('PillTabs', 'The one segmented control (24 imports + every module): links, toggles, tabs with counts, fill, six items, icon-only.', tabs)}

    {#snippet toggles()}
      <div class="flex min-w-0 flex-col gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <Toggle aria-label="Bold" variant="outline">B</Toggle>
          <Toggle aria-label="Italic">I</Toggle>
        </div>
        <ToggleGroup.Root type="multiple" variant="outline" bind:value={weekdays} aria-label="Weekdays" class="w-fit">
          {#each [['mo', 'Mo'], ['tu', 'Tu'], ['we', 'We'], ['th', 'Th'], ['fr', 'Fr'], ['sa', 'Sa'], ['su', 'Su']] as [code, l] (code)}
            <ToggleGroup.Item value={code} class="min-w-10">{l}</ToggleGroup.Item>
          {/each}
        </ToggleGroup.Root>
      </div>
    {/snippet}
    {@render section('Toggle · ToggleGroup', 'Reminders’ weekdays, editor toggles.', toggles)}

    {#snippet inputs()}
      <div class="grid min-w-0 gap-4 @2xl:grid-cols-2">
        <Field.Field>
          <Field.Label for="kit-name">Name</Field.Label>
          <Input id="kit-name" placeholder="Kindred Digital Labs" />
          <Field.Description>How the company is called everywhere.</Field.Description>
        </Field.Field>
        <Field.Field>
          <Field.Label for="kit-mail">Email</Field.Label>
          <Input id="kit-mail" type="email" value="not-an-email" aria-invalid="true" />
          <Field.Error>Enter an email address.</Field.Error>
        </Field.Field>
        <div class="flex min-w-0 flex-col gap-2">
          <Label for="kit-search">SearchField</Label>
          <SearchField id="kit-search" placeholder="Search everything" />
        </div>
        <div class="flex min-w-0 flex-col gap-2">
          <Label>Select</Label>
          <Select.Root type="single" value="week">
            <Select.Trigger class="w-full" aria-label="Default view">Week</Select.Trigger>
            <Select.Content>
              <Select.Item value="day">Day</Select.Item>
              <Select.Item value="week">Week</Select.Item>
              <Select.Item value="month">Month</Select.Item>
            </Select.Content>
          </Select.Root>
        </div>
        <div class="flex min-w-0 flex-col gap-2">
          <Label for="kit-native">NativeSelect</Label>
          <NativeSelect id="kit-native" containerClass="w-full" value="website">
            <optgroup label="Apps">
              <option value="console">Console</option>
              <option value="website">Website</option>
            </optgroup>
            <optgroup label="Not ready">
              <option value="shop" disabled>Shop</option>
            </optgroup>
          </NativeSelect>
        </div>
        <div class="flex min-w-0 flex-col gap-2">
          <Label for="kit-zone">Combobox trigger</Label>
          <Button id="kit-zone" role="combobox" aria-expanded="false" class="w-full justify-between font-normal">Europe/Berlin<ChevronDown class="opacity-50" /></Button>
        </div>
        <div class="flex min-w-0 flex-col gap-2">
          <Label for="kit-date">Date</Label>
          <Input id="kit-date" type="date" value="2026-12-22" />
        </div>
        <div class="flex min-w-0 flex-col gap-2">
          <Label for="kit-when">Date and time</Label>
          <Input id="kit-when" type="datetime-local" value="2026-12-22T15:30" />
        </div>
        <div class="flex min-w-0 flex-col gap-2 @2xl:col-span-2">
          <Label for="kit-note">Textarea</Label>
          <Textarea id="kit-note" placeholder="Write a note…" />
        </div>
      </div>
    {/snippet}
    {@render section('Input · Textarea · Field · SearchField · Select · Date', 'Forms (Input 52, Label 43, Textarea 17, SearchField 11 imports).', inputs)}

    {#snippet choices()}
      <div class="flex min-w-0 flex-col gap-3">
        <div class="flex items-center gap-2"><Switch id="kit-sw" bind:checked={on} /><Label for="kit-sw">Read aloud</Label></div>
        <div class="flex items-center gap-2"><Switch id="kit-sw2" size="sm" /><Label for="kit-sw2">Do not disturb (small)</Label></div>
        <div class="flex items-center gap-2"><Checkbox id="kit-cb" bind:checked /><Label for="kit-cb">Include the deadline</Label></div>
        <RadioGroup.Root bind:value={radio} aria-label="Repeat">
          <div class="flex items-center gap-2"><RadioGroup.Item value="daily" id="kit-r1" /><Label for="kit-r1">Every day</Label></div>
          <div class="flex items-center gap-2"><RadioGroup.Item value="weekly" id="kit-r2" /><Label for="kit-r2">Every week</Label></div>
        </RadioGroup.Root>
      </div>
    {/snippet}
    {@render section('Switch · Checkbox · RadioGroup', 'Settings rows and pickers.', choices)}

    {#snippet items()}
      <div class="flex min-w-0 flex-col gap-2">
        <Item.Root variant="outline">
          <Item.Media><UserAvatar name="Ony Yan" /></Item.Media>
          <Item.Content>
            <Item.Title>Ony Yan</Item.Title>
            <Item.Description>Marketing · emailed Acme 5× this week</Item.Description>
          </Item.Content>
          <Item.Actions><Button variant="outline" size="xs">Message</Button></Item.Actions>
        </Item.Root>
        <Item.Root variant="muted">
          <Item.Media variant="icon"><Archive /></Item.Media>
          <Item.Content>
            <Item.Title>An item whose title is much longer than the row can hold on a phone screen</Item.Title>
            <Item.Description>And its description is long too, so it wraps or truncates as the kit decides.</Item.Description>
          </Item.Content>
          <Item.Actions>
            <Button variant="ghost" size="icon-xs" aria-label="More"><ChevronDown /></Button>
          </Item.Actions>
        </Item.Root>
        <Item.Root href="/kit" size="xs">
          <Item.Content><Item.Title>A link row (xs)</Item.Title></Item.Content>
        </Item.Root>
      </div>
    {/snippet}
    {@render section('Item', 'List rows (15 imports).', items)}

    {#snippet cards()}
      <div class="grid min-w-0 gap-4 @2xl:grid-cols-2">
        <Card.Root>
          <Card.Header>
            <Card.Title>Set up your inbox</Card.Title>
            <Card.Description>A mailbox lives on a verified domain, and there is none yet.</Card.Description>
          </Card.Header>
          <Card.Content><Button>Go to Setup › Account</Button></Card.Content>
        </Card.Root>
        <Empty.Root class="border">
          <Empty.Header>
            <Empty.Media variant="icon"><Archive /></Empty.Media>
            <Empty.Title>Nothing archived yet</Empty.Title>
            <Empty.Description>Upload an invoice and it is kept for as long as the law asks.</Empty.Description>
          </Empty.Header>
        </Empty.Root>
        <Alert.Root>
          <Bell />
          <Alert.Title>Notifications are blocked.</Alert.Title>
          <Alert.Description>Allow notifications for this site in your browser’s settings.</Alert.Description>
        </Alert.Root>
        <div class="flex min-w-0 flex-col gap-2">
          <Skeleton class="h-4 w-3/4" /><Skeleton class="h-4 w-1/2" />
          <div class="flex items-center gap-2"><Spinner /><Text size="small" tone="muted">Loading…</Text></div>
        </div>
      </div>
    {/snippet}
    {@render section('Card · Empty · Alert · Skeleton · Spinner', 'Surfaces and states.', cards)}

    {#snippet avatars()}
      <div class="flex flex-wrap items-center gap-3">
        <UserAvatar name="Marketing Melanie" size="sm" />
        <UserAvatar name="Marketing Melanie" />
        <UserAvatar name="Ony Yan" size="lg" />
        <UserAvatar name="Alexander Bückner" size="xl" />
      </div>
    {/snippet}
    {@render section('UserAvatar', 'sm 24 · default 32 · lg · xl (21 imports).', avatars)}

    {#snippet tables()}
      <div class="min-w-0">
        <Table.Root>
          <Table.Header>
            <Table.Row><Table.Head>No.</Table.Head><Table.Head>File</Table.Head><Table.Head>Counterparty</Table.Head><Table.Head>Date</Table.Head><Table.Head>Status</Table.Head></Table.Row>
          </Table.Header>
          <Table.Body>
            <Table.Row><Table.Cell>A-0001</Table.Cell><Table.Cell>invoice-2026-12.pdf</Table.Cell><Table.Cell>netcup GmbH</Table.Cell><Table.Cell>21 Dec 2026</Table.Cell><Table.Cell><Badge variant="outline">Kept</Badge></Table.Cell></Table.Row>
            <Table.Row><Table.Cell>A-0002</Table.Cell><Table.Cell>contract-ony.pdf</Table.Cell><Table.Cell>Ony Yan</Table.Cell><Table.Cell>20 Dec 2026</Table.Cell><Table.Cell><Badge variant="outline">Held</Badge></Table.Cell></Table.Row>
          </Table.Body>
        </Table.Root>
      </div>
      <Breadcrumb.Root>
        <Breadcrumb.List>
          <Breadcrumb.Item><Breadcrumb.Link href="/kit">Settings</Breadcrumb.Link></Breadcrumb.Item>
          <Breadcrumb.Separator />
          <Breadcrumb.Item>Company</Breadcrumb.Item>
          <Breadcrumb.Separator />
          <Breadcrumb.Item><Breadcrumb.Page>Business ledger</Breadcrumb.Page></Breadcrumb.Item>
        </Breadcrumb.List>
      </Breadcrumb.Root>
      <Separator />
    {/snippet}
    {@render section('Table · Breadcrumb · Separator', 'The ledger archive table; the settings breadcrumb.', tables)}

    {#snippet overlays()}
      <div class="flex flex-wrap items-center gap-2">
        <Dialog.Root bind:open={dialogOpen}>
          <Dialog.Trigger>{#snippet child({ props })}<Button {...props} variant="outline" data-kit-open="dialog">Dialog</Button>{/snippet}</Dialog.Trigger>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>Edit note</Dialog.Title>
              <Dialog.Description>Change the note; the brain sees the new text.</Dialog.Description>
            </Dialog.Header>
            <Textarea value="Call Ony about the Krowdbase listing." />
            <Dialog.Footer>
              <Button variant="outline" onclick={() => (dialogOpen = false)}>Cancel</Button>
              <Button onclick={() => (dialogOpen = false)}>Save</Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Root>
        <AlertDialog.Root bind:open={alertOpen}>
          <AlertDialog.Trigger>{#snippet child({ props })}<Button {...props} variant="destructive" data-kit-open="alert">AlertDialog</Button>{/snippet}</AlertDialog.Trigger>
          <AlertDialog.Content>
            <AlertDialog.Header>
              <AlertDialog.Title>Delete 12 archived thoughts?</AlertDialog.Title>
              <AlertDialog.Description>They are gone for good; this cannot be undone.</AlertDialog.Description>
            </AlertDialog.Header>
            <AlertDialog.Footer>
              <AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
              <AlertDialog.Action>Delete</AlertDialog.Action>
            </AlertDialog.Footer>
          </AlertDialog.Content>
        </AlertDialog.Root>
        <Popover.Root>
          <Popover.Trigger>{#snippet child({ props })}<Button {...props} variant="outline" data-kit-open="popover">Popover</Button>{/snippet}</Popover.Trigger>
          <Popover.Content class="w-72">
            <Text size="small">A glass popover: blur and a translucent surface.</Text>
          </Popover.Content>
        </Popover.Root>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>{#snippet child({ props })}<Button {...props} variant="outline" data-kit-open="menu">Menu<ChevronDown data-icon="inline-end" /></Button>{/snippet}</DropdownMenu.Trigger>
          <DropdownMenu.Content class="w-56">
            <DropdownMenu.Label>Label as</DropdownMenu.Label>
            <DropdownMenu.Item><Inbox />Move to Inbox</DropdownMenu.Item>
            <DropdownMenu.Item><Archive />Archive</DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item variant="destructive"><Trash2 />Delete forever</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
        <Tooltip.Provider>
          <Tooltip.Root>
            <Tooltip.Trigger>{#snippet child({ props })}<Button {...props} variant="outline" size="icon" aria-label="Search"><Search /></Button>{/snippet}</Tooltip.Trigger>
            <Tooltip.Content>Search the company</Tooltip.Content>
          </Tooltip.Root>
        </Tooltip.Provider>
      </div>
    {/snippet}
    {@render section('Dialog · AlertDialog · Popover · DropdownMenu · Tooltip', 'Floating surfaces (Popover 17, Dialog 11 imports); the open states are shot separately.', overlays)}
  </div>
</PageFrame>
