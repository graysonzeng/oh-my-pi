Pool `{{pool}}` · agent `{{agent}}` · batch `{{batch}}` {{status}} ({{count}} item{{ "s" if multiple }}):
{% for item in items %}
- [{{ item.id }}] {{ item.status }} — {{ item.text }}
{% endfor %}
{% if parentIntegrateDecision %}Parent integrate: {{parentIntegrateDecision.classification}} / {{parentIntegrateDecision.action}}{% if parentIntegrateDecision.reasons %} ({{parentIntegrateDecision.reasons}}){% endif %}{% if parentIntegrateDecision.boundToWorkspaceVersion %} · bound {{parentIntegrateDecision.boundToWorkspaceVersion}}{% endif %} · finalAccepted=false
{% endif %}{{output}}
{% if remaining %}{{remaining}} item(s) still queued or running in this pool.{% else %}Pool queue drained.{% endif %} Transcript: history://{{agent}} · full output: agent://{{agent}}
