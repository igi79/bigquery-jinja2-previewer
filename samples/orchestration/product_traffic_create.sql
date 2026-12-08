-- Jinja2 template: open it to see it compiled with the params from orchestration.json
-- ("BigQuery Jinja2 Previewer: Show Compiled SQL", "... : Select Template Context")
select
    {{ country }} as country,
    {%- for p in periods %}
    date_sub(current_date, interval {{ p }} day) as from_{{ p }}d{% if not loop.last %},{% endif %}
    {%- endfor %}
