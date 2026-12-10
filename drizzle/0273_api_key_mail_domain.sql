-- A mail key may be limited to one sender domain (Owlery's domain-scoped API keys): it sends only From an
-- address on that domain and reads only that domain's analytics. NULL = any of the company's domains. The
-- domain name, not a reference: removing the domain leaves the key unable to send (closed), never wider.
ALTER TABLE "user_api_key" ADD COLUMN IF NOT EXISTS "mail_domain" text;
