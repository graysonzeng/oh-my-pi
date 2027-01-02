<task-result id="{{id}}" agent="{{agentName}}" status="{{status}}"{% if model %} model="{{model}}"{% endif %}{% if fallback %} fallback="true"{% endif %}{% if completionKind %} completionKind="{{completionKind}}"{% endif %} duration="{{duration}}">
{% if truncated and meta %}<meta lines="{{meta.lineCount}}" size="{{meta.charSize}}" />{% endif %}
<verification status="{{verificationStatus}}" parent-accepted="false" user-accepted="unknown"{% if integrateClassification %} classification="{{integrateClassification}}" action="{{integrateAction}}"{% endif %}>
Process completion is not verification or acceptance. Use the current workspace-bound evidence before integrating.
{% if parentOwnsVerification %}The parent owns the remaining checks. Run only missing or stale checks after integration; do not return the child to repeat parent-owned verification.{% endif %}
{% if integrateReasons %}Reasons: {{integrateReasons}}
{% endif %}{% for check in pendingChecks %}- {{check.id}}: {{check.reason}}
{% endfor %}</verification>
{% if abortReason %}
<abort-reason>{{abortReason}}{% if resumable %} — the agent is still live with its full context; message it via `write agent://{{id}}` to resume instead of redoing the work.{% endif %}</abort-reason>
{% endif %}
{% if error %}
<error>{{error}}</error>
{% endif %}
{% if truncated %}
<preview full-output="agent://{{id}}">
{{preview}}
</preview>
{% else %}
<output>
{{preview}}
</output>
{% endif %}
{% if handedOffJobs %}
<handed-off-jobs>
These jobs are now yours. Need a result? Use `wait`. To cancel, write empty `content` to `proc://<id>/kill`.
{% for job in handedOffJobs %}
- `{{job.id}}`: {{job.label}}; {% if job.observeOnly %}observe-only; {% endif %}{% if job.deadline %}deadline {{job.deadline}}{% else %}no deadline{% endif %}
{% endfor %}
</handed-off-jobs>
{% endif %}
{% if mergeSummary %}
<merge-summary>
{{mergeSummary}}
</merge-summary>
{% endif %}
</task-result>
