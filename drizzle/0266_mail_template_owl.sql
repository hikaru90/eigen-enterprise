-- Owlery's visual email builder in Email › Marketing mail (plan/progress.md, 2026-12-10): a template
-- may now be written in format 'owl', its body the builder's JSON document (shell + sections +
-- preheader + slot values). Widens the check (expand only: every old row stays valid). Layouts
-- keep 'mjml' | 'html': an owl template carries its own frame and never uses a layout.
ALTER TABLE "mail_templates" DROP CONSTRAINT IF EXISTS "mail_templates_format_check";
ALTER TABLE "mail_templates" ADD CONSTRAINT "mail_templates_format_check" CHECK ("format" IN ('mjml', 'html', 'owl'));
