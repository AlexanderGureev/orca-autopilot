#!/usr/bin/perl
# Stands in for Claude Code and Codex. It never calls a model or the network.
use strict;
use warnings;
use utf8;
use JSON::PP;

my $codex = shift(@ARGV) eq 'codex';
if (grep { $_ eq '--help' } @ARGV) {
    print map { "  $_\n" } $codex ? ('--json', '--output-schema <FILE>', 'resume [SESSION_ID]', '-c, --config <key=value>', '-m, --model <MODEL>')
        : ('--print', '--output-format <format>  (choices: "text", "json", "stream-json")',
           '--verbose', '--json-schema <schema>', '--resume <id>', '--model <model>', '--effort <level>');
    exit;
}

# Autopilot gives an agent a clean environment, so the demo settings are files in its HOME.
sub setting {
    open my $in, '<', "$ENV{HOME}/$_[0]" or return '';
    return <$in> // '';
}

my $input = decode_json(do { local $/; <STDIN> });
my $q = $input->{request};
# A direct workflow has no job in its step paths.
my ($step) = $q->{nodeId} =~ m{([^/]+)$};
my $pace = setting('pace') || 1;
# A continued step keeps its session, any other attempt opens a new one.
my ($resumed) = grep { defined } map { $ARGV[$_] =~ /^(?:--)?resume$/ ? $ARGV[$_ + 1] : undef } 0 .. $#ARGV;
my $session = $resumed // "demo-$q->{runId}-$q->{attemptId}" =~ tr{/:}{--}r;
$| = 1;

my %ru = setting('lang') ne 'ru' ? () : (
    'Going through the scenarios of the spec.' => 'Прохожу сценарии из спеки.',
    'Checking the module boundaries.' => 'Проверяю границы модулей.',
    'Fixing the remark: the range now includes its last day.' => 'Исправляю замечание: теперь период включает последний день.',
);

sub emit { print encode_json($_[0]), "\n" or die $! }
sub rest { select undef, undef, undef, $_[0] * $pace }
sub say_line {
    my $text = $ru{$_[0]} // $_[0];
    emit($codex ? {type => 'item.completed', item => {type => 'agent_message', text => $text}}
                : {type => 'assistant', message => {content => [{type => 'text', text => $text}]}});
}
my $calls = 0;
sub use_tool {
    my ($name, $target, $pause) = @_;
    my $id = 'call_' . ++$calls;
    emit($codex ? {type => 'item.started', item => {id => $id, type => 'command_execution', command => $target}}
                : {type => 'assistant', message => {content => [{type => 'tool_use', id => $id, name => $name, input => {file_path => $target}}]}});
    rest($pause // 0.6);
    emit($codex ? {type => 'item.completed', item => {id => $id, type => 'command_execution', command => $target, exit_code => 0, aggregated_output => ''}}
                : {type => 'user', message => {content => [{type => 'tool_result', tool_use_id => $id, content => 'ok'}]}});
}
sub put {
    my ($path, $text) = @_;
    open my $out, '>:encoding(UTF-8)', $path or die "$path: $!";
    print $out $text;
    close $out or die $!;
}
sub question_text {
    return <<'RU' if %ru;
Загружать только CSV или ещё Excel?

1. **Только CSV** (рекомендую). Без новой зависимости, а экспорт уже пишет те же колонки.
2. **CSV и Excel.** Клиенты получат оба формата, но в проект придётся добавить `xlsx`.

## Что я выяснил

В списке клиентов 4 колонки: имя, телефон, почта и заметка. Экспорт из задачи 010 пишет их в том же порядке.
RU
    return <<'TEXT';
Import CSV only, or Excel too?

1. **CSV only** (recommended). No new dependency, and the export already writes the same columns.
2. **CSV and Excel.** Customers get both formats, but `xlsx` has to join the project.

## What I found

The customer list has 4 columns: name, phone, e-mail and note. The export from task 010 writes them in this order, so a CSV import can read its own files back without any settings.

| | CSV | Excel |
|---|---|---|
| New dependency | no | `xlsx`, 2.1 MB |
| Work left | an hour | a day |
| Dates | as text | need a time zone |

Excel files also bring *merged cells* and several sheets. I would have to ask which sheet to read:

```
importCustomers(file, { sheet: 'Customers', skip: 1 })
```

> If you choose CSV, I will leave Excel for a separate task.
TEXT
}
sub reply {
    my $response = {response => $_[0]};
    if ($codex) {
        emit({type => 'item.completed', item => {type => 'agent_message',
              text => JSON::PP->new->ascii->encode($response)}});
        emit({type => 'turn.completed'});
    } else {
        emit({type => 'result', session_id => $session, is_error => JSON::PP::false,
              structured_output => $response});
    }
    exit;
}

my $gone = $resumed && setting('fail') eq "$step lost";
emit($codex ? {type => 'thread.started', thread_id => $session}
            : {type => 'system', subtype => 'init', session_id => $session}) unless $gone;
emit({type => 'turn.started'}) if $codex && !$gone;

my %plans = (
    'export-csv'     => ['Adding a Download CSV button to the order table.', 'Checking the export on an empty table.'],
    'date-filter'    => ['Adding a date range and passing it to the query.', 'Checking the ends of the range.'],
    'import-clients' => ['Looking at how the customer list works now.', 'Building the CSV import.'],
    'dark-theme'     => ['Moving the colours to variables.', 'Adding the theme switch.'],
    'order-search'   => ['Adding a search by number and customer name.', 'Checking the search on a long list.'],
    'order-status'   => ['Adding a status column to the order table.', 'Checking the statuses.'],
    'order-tags'     => ['Adding a tags column to the order table.', 'Checking the tags.'],
    'order-notes'    => ['Adding a note field to the order card.', 'Checking that the note is saved.'],
);

# DEMO_FAIL is a step and how it fails: with a word of the agent, at the limit of the provider, or at
# the limit with a conversation that nobody can continue later.
my ($fails, $how) = split ' ', setting('fail');
if (($fails // '') eq $step) {
    if (!$how) {
        say_line('The schema of the order table is missing.');
        reply({status => 'failed', message => 'Could not find the schema of the order table.'});
    }
    if ($gone) {
        emit($codex ? {type => 'error', error => {code => 'thread_not_found'}}
                    : {type => 'result', is_error => JSON::PP::true, error => {code => 'session_not_found'}});
        exit 1;
    }
    say_line($plans{'dark-theme'}[0]);
    use_tool('Read', 'src/orders.txt');
    emit($codex ? {type => 'turn.failed', error => {message => 'The usage limit is reached.'}}
                : {type => 'result', subtype => 'error_during_execution', session_id => $session,
                   is_error => JSON::PP::true, api_error_status => 429});
    exit 1;
}

# Tasks 016 and 017 change the same line, so the second one meets a conflict.
if ($step eq 'candidate') {
    say_line('Both changes add a column to the order table. Keeping both.');
    use_tool('Read', 'src/orders.txt');
    rest(4);
    open my $in, '<:encoding(UTF-8)', 'src/orders.txt' or die $!;
    my %columns = map { $_ => 1 } grep { !/^(<<<<<<<|=======|>>>>>>>|\|\|\|\|\|\|\|)/ } map { chomp; $_ } <$in>;
    put('src/orders.txt', join('', map { "$_\n" } sort keys %columns));
    use_tool('Edit', 'src/orders.txt');
    reply({status => 'completed', outputs => {}, message => 'The table keeps both columns.'});
}

if ($step eq 'impl') {
    my ($id, $name) = $q->{inputs}{spec} =~ m{(\d+)-([^/]+)\.md$} or die "Unknown spec\n";
    my $plan = $plans{$name} // ['Reading the spec.', 'Checking the result.'];

    if ($q->{repair}) {
        say_line('Fixing the remark: the range now includes its last day.');
        rest(6);
        put("src/$name.txt", "Done: $name, last day included\n");
        reply({status => 'completed', outputs => {}, message => 'The remark is fixed.'});
    }

    say_line($plan->[0]);
    use_tool('Read', $_) for "spec/actual/$id-$name.md", 'src/orders.txt';
    rest(6);
    if ($name eq 'import-clients' && !exists $q->{answer}) {
        reply({status => 'blocked',
               message => question_text()});
    }
    say_line(exists $q->{answer} ? 'Got the answer, going on with the import.' : $plan->[1]);
    put('src/orders.txt', "Order table: $name\n") if $name =~ /^order-(status|tags)$/;
    put("src/$name.txt", "Done: $name\n" . (exists $q->{answer} ? "Decision: $q->{answer}\n" : ''));
    use_tool('Edit', "src/$name.txt");
    use_tool('Bash', 'demo-verify', 1);
    rest(5);

    mkdir 'spec/archive';
    my $spec = "spec/actual/$id-$name.md";
    rename $spec, "spec/archive/$id-$name.md" or die "$spec: $!" if -f $spec;
    put("spec/archive/$id-$name-log.md",
        "+++\nformat = 1\nstate = \"completed\"\n+++\n\n1. src/$name.txt describes the feature.\n\nThe project check passed.\n");
    reply({status => 'completed', outputs => {}, message => 'Done, the checks pass.'});
}

if ($step eq 'draft') {
    say_line('Collecting what changed in the shop.');
    rest(4);
    reply({status => 'blocked', message => 'Should the notes be formal or friendly?'}) unless exists $q->{answer};
    say_line('Writing the notes in the tone you chose.');
    rest(4);
}

if ($step eq 'fix') {
    my ($words) = lc($q->{inputs}{ticket}) =~ /^the (\w+(?: \w+)?)/;
    my $name = ($words // 'ticket') =~ tr/ /-/r;
    say_line('Looking for the cause.');
    use_tool('Read', 'src/orders.txt');
    rest(5);
    put("src/fix-$name.txt", "Fixed: $q->{inputs}{ticket}\n");
    use_tool('Edit', "src/fix-$name.txt");
    reply({status => 'completed', outputs => {}, message => 'Fixed, the checks pass.'});
}

if ($step eq 'letter') {
    my $in = $q->{inputs};
    say_line('Reading the brief.');
    rest(4);
    say_line('Writing the letter.');
    rest(4);
    my $hello = $in->{tone} eq 'formal' ? 'Dear customers,' : 'Hi there,';
    my $who = $in->{subscribers} ? 'As a subscriber, you' : 'You';
    reply({status => 'completed', message => 'The letter is ready.',
           outputs => {text => "$hello\n\n$in->{topic}\n\n$who get **$in->{discount}%** off this week.\n\nYour shop"}});
}

if ($step eq 'architecture' || $step eq 'review') {
    my $late = -f 'src/date-filter.txt' && $step eq 'review' && !$q->{previousOutputs};
    say_line($step eq 'review' ? 'Going through the scenarios of the spec.' : 'Checking the module boundaries.');
    use_tool('Read', $_) for 'src/orders.txt', 'src';
    rest($step eq 'review' ? 8 : 5);

    # Task 011 goes back to its author once.
    my $strict = 0;
    if ($late && open my $in, '<:encoding(UTF-8)', 'src/date-filter.txt') {
        my $text = <$in>;
        $strict = $text !~ /included/;
    }
    reply({status => 'completed', outputs => {accepted => $strict ? JSON::PP::false : JSON::PP::true},
           message => $strict ? 'The last day of the range is left out.' : 'No remarks.'});
}

reply({status => 'completed', outputs => {}, message => 'Done.'});
