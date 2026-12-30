/**
 * The Owl section library (Owlery's starters/*.owl.html), kept as strings so
 * every runtime loads it: the app, the `ee` CLI and the tools (no Vite `?raw`
 * import). Colours, fonts and radius carry `data-owl-token` references to the
 * email brand (templates/brand.ts: primary, primaryForeground, background,
 * surface, foreground, mutedForeground, border, font, headingFont, radius);
 * the literals beside them are Owlery's neutral defaults, replaced by the
 * brand when a section is taken from the library (library.ts) and again at
 * every compile. The footer carries {{ unsubscribe_url }} and the sender
 * address every marketing mail needs. Client-safe: plain strings.
 */

export type StarterComponent = {
  key: string
  name: string
  role: 'shell' | 'section'
  description: string
  html: string
}

export const OWL_BASE_LAYOUT: StarterComponent = {
  key: 'base-layout',
  name: 'Base layout',
  role: 'shell',
  description: 'Full document shell: backdrop, 620px canvas, preheader.',
  html: `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<style data-owl-base-css>
:root{color-scheme:light only;}
html,body{margin:0!important;padding:0!important;width:100%!important;}
img{max-width:100%!important;height:auto!important;border:0;}
table{border-collapse:collapse;}
@media only screen and (max-width:620px){
.owl-stack{display:block!important;width:100%!important;max-width:100%!important;box-sizing:border-box;padding-right:0!important;}
.owl-stack + .owl-stack{padding-top:18px!important;}
.owl-pad{padding-left:24px!important;padding-right:24px!important;}
.owl-box{padding-left:24px!important;padding-right:24px!important;}
.owl-h1{font-size:34px!important;}
.owl-h2{font-size:26px!important;}
}
</style>
<style data-owl-light-css></style>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
</head>
<body class="body" data-owl-token="background-color:background;color:foreground" style="margin:0;padding:0;width:100%;background-color:#F5F5F5;background-image:linear-gradient(#F5F5F5,#F5F5F5);color:#262626;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;" data-owl-preheader data-owl-slot="preheader" data-owl-slot-type="text" data-owl-slot-label="Preview text">Preview text</div>
<table role="presentation" data-owl-component="base-layout" data-owl-role="shell" data-owl-token="background-color:background;color:foreground" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F5F5F5" style="width:100%;background-color:#F5F5F5;background-image:linear-gradient(#F5F5F5,#F5F5F5);color:#262626;">
<tbody>
<tr>
<td align="center" valign="top" data-owl-token="background-color:background;color:foreground" style="padding:32px 12px;background-color:#F5F5F5;background-image:linear-gradient(#F5F5F5,#F5F5F5);color:#262626;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" data-owl-token="background-color:surface;color:foreground;font-family:font" bgcolor="#FFFFFF" style="width:100%;max-width:620px;margin:0 auto;background-color:#FFFFFF;background-image:linear-gradient(#FFFFFF,#FFFFFF);color:#262626;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;">
<tbody>
<tr>
<td data-owl-token="background-color:surface;color:foreground" style="width:100%;background-color:#FFFFFF;color:#262626;">
<div class="gmail-blend-screen"><div class="gmail-blend-difference">
<!--owl:sections-->
</div></div>
</td>
</tr>
</tbody>
</table>
</td>
</tr>
</tbody>
</table>
</body>
</html>`,
}

const STARTER_LOGO_HEADER: StarterComponent = {
  key: 'logo-header',
  name: 'Logo header',
  role: 'section',
  description: 'Brand logo at the top, left-aligned.',
  html: `<table role="presentation" data-owl-component="logo-header" data-owl-role="section" width="100%" cellpadding="0" cellspacing="0" border="0" style="color:#262626;" data-owl-token="color:foreground">
<tbody>
<tr>
<td align="left" style="padding:24px 24px 8px 24px;color:#262626;" data-owl-token="color:foreground">
<a href="https://example.com" target="_blank" style="text-decoration:none;display:inline-block;border:0;color:#262626;" data-owl-slot="logo_link" data-owl-slot-type="url" data-owl-slot-label="Logo link" data-owl-token="color:foreground">
<img src="https://placehold.co/93x24?text=Brand" alt="Brand" width="93" style="display:block;width:93px;height:auto;max-width:100%;" data-owl-slot="logo" data-owl-slot-type="image" data-owl-slot-label="Logo">
</a>
</td>
</tr>
</tbody>
</table>`,
}

const STARTER_HEADING: StarterComponent = {
  key: 'heading',
  name: 'Heading',
  role: 'section',
  description: 'Section heading (h2).',
  html: `<table role="presentation" data-owl-component="heading" data-owl-role="section" width="100%" cellpadding="0" cellspacing="0" border="0" style="color:#262626;" data-owl-token="color:foreground">
<tbody>
<tr>
<td style="padding:16px 24px 8px 24px;color:#262626;" data-owl-token="color:foreground">
<h2 data-owl-token="color:foreground;font-family:headingFont" style="margin:0;font-size:24px;line-height:1.25;font-weight:bold;color:#262626;" data-owl-slot="heading" data-owl-slot-type="text" data-owl-slot-label="Heading">Hello friend</h2>
</td>
</tr>
</tbody>
</table>`,
}

const STARTER_TEXT: StarterComponent = {
  key: 'text',
  name: 'Text',
  role: 'section',
  description: 'Body paragraph.',
  html: `<table role="presentation" data-owl-component="text" data-owl-role="section" width="100%" cellpadding="0" cellspacing="0" border="0" style="color:#262626;" data-owl-token="color:foreground">
<tbody>
<tr>
<td style="padding:8px 24px;color:#262626;" data-owl-token="color:foreground">
<p style="margin:0;font-size:16px;line-height:1.5;color:#262626;" data-owl-slot="text" data-owl-slot-type="text" data-owl-slot-label="Text" data-owl-token="color:foreground">Write a short, benefit-focused paragraph here. Keep it to one to three sentences.</p>
</td>
</tr>
</tbody>
</table>`,
}

const STARTER_HERO_IMAGE: StarterComponent = {
  key: 'hero-image',
  name: 'Hero image',
  role: 'section',
  description: 'Full-width featured image.',
  html: `<table role="presentation" data-owl-component="hero-image" data-owl-role="section" width="100%" cellpadding="0" cellspacing="0" border="0" style="color:#262626;" data-owl-token="color:foreground">
<tbody>
<tr>
<td align="center" style="padding:16px 0;color:#262626;" data-owl-token="color:foreground">
<a href="https://example.com" target="_blank" style="text-decoration:none;border:0;color:#262626;" data-owl-slot="hero_link" data-owl-slot-type="url" data-owl-slot-label="Hero link" data-owl-token="color:foreground">
<img src="https://placehold.co/600x200/F8F8F8/999999?text=Hero+image" alt="Hero image" style="display:block;width:100%;max-width:100%;height:auto;" data-owl-slot="hero" data-owl-slot-type="image" data-owl-slot-label="Hero image">
</a>
</td>
</tr>
</tbody>
</table>`,
}

const STARTER_CTA_BUTTON: StarterComponent = {
  key: 'cta-button',
  name: 'Call to action',
  role: 'section',
  description: 'Single-button primary CTA.',
  html: `<table role="presentation" data-owl-component="cta-button" data-owl-role="section" width="100%" cellpadding="0" cellspacing="0" border="0" style="color:#262626;" data-owl-token="color:foreground">
<tbody>
<tr>
<td style="padding:16px 24px;color:#262626;" data-owl-token="color:foreground">
<a href="https://example.com" target="_blank" data-owl-token="background-color:primary;color:primaryForeground;border-radius:radius" style="display:inline-block;background-color:#0A2540;color:#FFFFFF;font-size:16px;font-weight:bold;text-decoration:none;padding:12px 24px;border-radius:6px;line-height:1.2;" data-owl-slot="cta_url" data-owl-slot-type="url" data-owl-slot-label="Button link"><span data-owl-token="background-color:primary;color:primaryForeground" style="background-color:#0A2540;color:#FFFFFF;" data-owl-slot="cta_text" data-owl-slot-type="text" data-owl-slot-label="Button label">Get started</span></a>
</td>
</tr>
</tbody>
</table>`,
}

const STARTER_DIVIDER: StarterComponent = {
  key: 'divider',
  name: 'Divider',
  role: 'section',
  description: 'Hairline separator.',
  html: `<table role="presentation" data-owl-component="divider" data-owl-role="section" width="100%" cellpadding="0" cellspacing="0" border="0" style="color:#262626;" data-owl-token="color:foreground">
<tbody>
<tr>
<td style="padding:16px 24px;color:#262626;" data-owl-token="color:foreground">
<div data-owl-token="border-top-color:border;color:foreground" style="border-top:1px solid #E0DFDD;font-size:1px;line-height:1px;color:#262626;">&nbsp;</div>
</td>
</tr>
</tbody>
</table>`,
}

const STARTER_SPACER: StarterComponent = {
  key: 'spacer',
  name: 'Spacer',
  role: 'section',
  description: 'Vertical breathing room.',
  html: `<table role="presentation" data-owl-component="spacer" data-owl-role="section" width="100%" cellpadding="0" cellspacing="0" border="0" style="color:#262626;" data-owl-token="color:foreground">
<tbody>
<tr>
<td style="padding:0;color:#262626;" data-owl-token="color:foreground">
<div style="height:24px;line-height:24px;font-size:1px;color:#262626;" data-owl-token="color:foreground">&nbsp;</div>
</td>
</tr>
</tbody>
</table>`,
}

const STARTER_TWO_COLUMN: StarterComponent = {
  key: 'two-column',
  name: 'Two columns',
  role: 'section',
  description: 'Two stackable columns on mobile.',
  html: `<table role="presentation" data-owl-component="two-column" data-owl-role="section" width="100%" cellpadding="0" cellspacing="0" border="0" style="color:#262626;" data-owl-token="color:foreground">
<tbody>
<tr>
<td style="padding:8px 0;color:#262626;" data-owl-token="color:foreground">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;color:#262626;" data-owl-token="color:foreground">
<tbody>
<tr>
<td width="50%" class="owl-stack" style="width:50%;padding-right:12px;vertical-align:top;color:#262626;" data-owl-token="color:foreground">
<p style="margin:0;font-size:16px;line-height:1.5;color:#262626;" data-owl-slot="col_1_text" data-owl-slot-type="text" data-owl-slot-label="Left column" data-owl-token="color:foreground">Left column copy.</p>
</td>
<td width="50%" class="owl-stack" style="width:50%;vertical-align:top;color:#262626;" data-owl-token="color:foreground">
<p style="margin:0;font-size:16px;line-height:1.5;color:#262626;" data-owl-slot="col_2_text" data-owl-slot-type="text" data-owl-slot-label="Right column" data-owl-token="color:foreground">Right column copy.</p>
</td>
</tr>
</tbody>
</table>
</td>
</tr>
</tbody>
</table>`,
}

const STARTER_FOOTER_LEGAL: StarterComponent = {
  key: 'footer-legal',
  name: 'Footer',
  role: 'section',
  description: 'Hairline footer with sender address and unsubscribe link.',
  html: `<table role="presentation" data-owl-component="footer-legal" data-owl-role="section" width="100%" cellpadding="0" cellspacing="0" border="0" style="color:#262626;" data-owl-token="color:foreground">
<tbody>
<tr>
<td style="padding:24px;color:#262626;" data-owl-token="color:foreground">
<div data-owl-token="border-top-color:border;color:foreground" style="border-top:1px solid #E0DFDD;font-size:1px;line-height:1px;color:#262626;">&nbsp;</div>
<p data-owl-token="color:mutedForeground" style="margin:16px 0 8px 0;font-size:14px;line-height:1.5;color:#6F6E6A;" data-owl-slot="footer_text" data-owl-slot-type="text" data-owl-slot-label="Footer note">You are receiving this email because you signed up for updates.</p>
<p data-owl-token="color:mutedForeground" style="margin:0;font-size:14px;line-height:1.5;color:#6F6E6A;"><span data-owl-token="color:mutedForeground" style="color:#6F6E6A;" data-owl-slot="footer_address" data-owl-slot-type="text" data-owl-slot-label="Sender address">{{ brand.companyName | "Company" }} &middot; 1 Example Street, Berlin</span> &middot; <a href="{{ unsubscribe_url }}" data-owl-token="color:mutedForeground" style="color:#6F6E6A;text-decoration:underline;">Unsubscribe</a></p>
</td>
</tr>
</tbody>
</table>`,
}

/** The whole library: the shell first, then the sections by name. */
export const STARTERS: StarterComponent[] = [
  OWL_BASE_LAYOUT,
  STARTER_LOGO_HEADER,
  STARTER_HEADING,
  STARTER_TEXT,
  STARTER_HERO_IMAGE,
  STARTER_CTA_BUTTON,
  STARTER_DIVIDER,
  STARTER_SPACER,
  STARTER_TWO_COLUMN,
  STARTER_FOOTER_LEGAL,
].sort((a, b) => (a.role === 'shell' ? -1 : b.role === 'shell' ? 1 : a.name.localeCompare(b.name)))

export function starterByKey(key: string): StarterComponent | undefined {
  return STARTERS.find((s) => s.key === key)
}

/** The sections a new email starts with (under the base layout). */
export const NEW_EMAIL_SECTION_KEYS = ['heading', 'text', 'cta-button', 'footer-legal'] as const
