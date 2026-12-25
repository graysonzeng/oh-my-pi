Role: {{role}}
Task: {{taskClass}}
Goal: {{goal}}
{% if hasConstraints %}

Constraints:
{% for item in constraints %}
- {{item}}
{% endfor %}
{% endif %}
{% if hasAcceptance %}

Acceptance:
{% for item in acceptance %}
- {{item}}
{% endfor %}
{% endif %}
{% if hasCompletion %}

Completion:
{% for item in completion %}
- {{item}}
{% endfor %}
{% endif %}
