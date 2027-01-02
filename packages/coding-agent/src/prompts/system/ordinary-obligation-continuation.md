<system-reminder>
Explicit completion obligations remain open:
{% for item in obligations %}
- {{item.label}} (`{{item.id}}`)
{% endfor %}

Continue working until each obligation is resolved or explicitly blocked. Do not claim completion while any listed obligation remains open.
(Continuation {{attempt}}/{{cap}})
</system-reminder>
