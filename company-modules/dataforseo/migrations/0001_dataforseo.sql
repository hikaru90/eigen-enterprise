-- DataForSEO module tables (plan/phase-seo-modules.md §3). Runs as the module's own role in its
-- own schema; table names need no schema prefix.

-- What to track: one row per keyword × location × language. Untracking sets active = false, so
-- the history in rank and volume keeps its keyword.
CREATE TABLE keyword (
  id bigserial PRIMARY KEY,
  keyword text NOT NULL,
  location_code integer NOT NULL,
  language_code text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (keyword, location_code, language_code)
);

-- Every answer DataForSEO sent for a request worth keeping, by the request's hash (method, path,
-- body and the period it is for), so the same request in the same period is never paid twice.
CREATE TABLE raw (
  hash text PRIMARY KEY,
  endpoint text NOT NULL,
  request jsonb NOT NULL,
  response jsonb NOT NULL,
  cost numeric(14, 6) NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

-- The cost of every request DataForSEO answered (its top-level `cost`, USD), free ones included.
CREATE TABLE spend (
  id bigserial PRIMARY KEY,
  endpoint text NOT NULL,
  cost numeric(14, 6) NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX spend_at_idx ON spend (at);

-- SERP tasks posted to the standard queue and not yet collected (one per keyword × day × engine).
CREATE TABLE serp_task (
  id text PRIMARY KEY,
  keyword_id bigint NOT NULL REFERENCES keyword (id),
  day date NOT NULL,
  engine text NOT NULL,
  depth integer NOT NULL,
  posted_at timestamptz NOT NULL DEFAULT now(),
  collected_at timestamptz,
  UNIQUE (keyword_id, day, engine)
);

-- Day × keyword × engine: the first organic result on the target domain (null = not in the
-- results checked, `depth` deep).
CREATE TABLE rank (
  day date NOT NULL,
  keyword_id bigint NOT NULL REFERENCES keyword (id),
  engine text NOT NULL,
  position integer,
  url text,
  depth integer NOT NULL,
  task_id text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, keyword_id, engine)
);

-- Monthly search volume (Google Ads), one row per keyword × month.
CREATE TABLE volume (
  keyword_id bigint NOT NULL REFERENCES keyword (id),
  year integer NOT NULL,
  month integer NOT NULL,
  search_volume integer,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (keyword_id, year, month)
);

-- The questions asked of AI engines every week.
CREATE TABLE geo_question (
  id bigserial PRIMARY KEY,
  question text NOT NULL,
  location_code integer NOT NULL,
  language_code text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (question, location_code, language_code)
);

-- One question × AI engine × ISO week, as DataForSEO reported it: whether a brand entity on the
-- target domain was named (null when the engine reports no brand URLs), whether a cited source is
-- on the target domain, the cited URLs and the start of the answer.
CREATE TABLE geo_check (
  id bigserial PRIMARY KEY,
  question_id bigint NOT NULL REFERENCES geo_question (id),
  engine text NOT NULL,
  week text NOT NULL,
  status text NOT NULL,
  model text,
  mentioned boolean,
  cited boolean,
  cited_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  answer_excerpt text,
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (question_id, engine, week)
);
