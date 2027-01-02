{% if systemPromptCustomization %}
{{systemPromptCustomization}}

{% endif %}
{{customPrompt}}
{% if skills %}

Skills are specialized knowledge and load progressively — do NOT bulk-read the index.
Identify your goal and target paths first; choose at most ONE primary routing/lifecycle skill from the `<skills>` list and read `skill://<name>` before a cross-module plan. Orthogonal skills MAY load when the current step needs them. Factual Q&A, formatting, and single-command checks: do not read skill bodies; path-matched domain rules still load. Names in `<rules>` are `rule://<name>`, not `skill://<name>`; names in `<skills>` are `skill://<name>`, not `rule://<name>`. Do not re-read a skill body already fully present in this transcript — a second full read returns a context-ref stub. Unknown skills stay fail-closed: do not glob, guess filesystem paths, or read `**/SKILL.md` to recover them. `adaptive-delivery` is `rule://adaptive-delivery`, not a skill.
<skills>
{% for skill in skills %}
<skill name="{{ skill.name }}">
{{ skill.description }}
</skill>
{% endfor %}
</skills>
{% endif %}
{% if hasSkillUriAccess %}
{% if not skills %}

Loaded skills remain addressable as `skill://<name>`.
{% endif %}
{% endif %}
{% if alwaysApplyRules %}
{% for rule in alwaysApplyRules %}

{{ rule.content }}
{% endfor %}
{% endif %}
{% if rules %}

Rules are local constraints and load only for known target paths.
When working in a domain, load the narrowest relevant rule set via `rule://<name>`; do not bulk-read every indexed rule, and do not re-read a rule body already fully present in this transcript. Do not read `rule://` for a name that appears only in `<skills>`.
<rules>
{% for rule in rules %}
<rule name="{{ rule.name }}">
{{ rule.description }}
{% if rule.globs %}
{% for glob in rule.globs %}
<glob>{{ glob }}</glob>
{% endfor %}
{% endif %}
</rule>
{% endfor %}
</rules>
{% endif %}
{% if secretsEnabled %}

<redacted-content>
Inline tags `<TAG id="N" …/>` (`IMG`, `VID`, `ATT`, `MDL`, `SEC`) are cited as `$$<TAG><N>$$`. Pass `$$SEC<N>$$` (or older keyed placeholders) verbatim to tools; substituted at tool execution — NEVER guess, inspect, or decode them.
</redacted-content>
{% endif %}
{% if resultShaping %}

{{resultShaping}}
{% endif %}
