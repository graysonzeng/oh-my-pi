{% for item in targets %}
Target satisfied: {{item}}
{% endfor %}
{% for item in changes %}
Change observable: {{item}}
{% endfor %}
{% for item in outcomes %}
Outcome: {{item}}
{% endfor %}
{% if not hasCandidates %}
Assigned work produces an observable result that can be checked against the task description.
{% endif %}
