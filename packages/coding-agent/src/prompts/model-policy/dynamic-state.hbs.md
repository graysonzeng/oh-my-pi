Turn/Stage: {{turnOrStageId}}

Unresolved:
{% if unresolvedItems %}
{% for item in unresolvedItems %}
- {{item.id}} ({{item.kind}}/{{item.status}})
{% endfor %}
{% else %}
- none
{% endif %}

Required artifacts:
{% if requiredArtifacts %}
{% for item in requiredArtifacts %}
- {{item.kind}}: {{item.presence}}
{% endfor %}
{% else %}
- none tracked
{% endif %}

Verification:
{% if verificationEvidence %}
{% for item in verificationEvidence %}
- {{item.commandOrCheck}}: {{item.status}}
{% endfor %}
{% else %}
- none
{% endif %}

Scope: {{scopeStatus}}
