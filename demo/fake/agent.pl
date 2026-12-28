#!/usr/bin/perl
# Stands in for Claude Code and Codex. It never calls a model or the network.
use strict;
use warnings;
use utf8;
use JSON::PP;

my $codex = shift(@ARGV) eq 'codex';
if (grep { $_ eq '--help' } @ARGV) {
    print map { "  $_\n" } $codex ? ('--json', '--output-schema <FILE>', 'resume [SESSION_ID]')
        : ('--print', '--output-format <format>  (choices: "text", "json", "stream-json")',
           '--verbose', '--json-schema <schema>', '--resume <id>');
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
my ($session) = grep { defined } map { $ARGV[$_] =~ /^(?:--)?resume$/ ? $ARGV[$_ + 1] : undef } 0 .. $#ARGV;
$session //= "demo-$q->{runId}-$q->{attemptId}" =~ tr{/:}{--}r;
$| = 1;

sub emit { print encode_json($_[0]), "\n" or die $! }
sub rest { select undef, undef, undef, $_[0] * $pace }
sub say_line {
    my ($text) = @_;
    emit($codex ? {type => 'item.completed', item => {type => 'agent_message', text => $text}}
                : {type => 'assistant', message => {content => [{type => 'text', text => $text}]}});
}
sub put {
    my ($path, $text) = @_;
    open my $out, '>:encoding(UTF-8)', $path or die "$path: $!";
    print $out $text;
    close $out or die $!;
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

emit($codex ? {type => 'thread.started', thread_id => $session}
            : {type => 'system', subtype => 'init', session_id => $session});

my %plans = (
    'export-csv'     => ['Adding a Download CSV button to the order table.', 'Checking the export on an empty table.'],
    'date-filter'    => ['Adding a date range and passing it to the query.', 'Checking the ends of the range.'],
    'import-clients' => ['Looking at how the customer list works now.', 'Building the CSV import.'],
    'dark-theme'     => ['Moving the colours to variables.', 'Adding the theme switch.'],
    'order-search'   => ['Adding a search by number and customer name.', 'Checking the search on a long list.'],
    'order-notes'    => ['Adding a note field to the order card.', 'Checking that the note is saved.'],
);

if (setting('fail') eq $step) {
    say_line('The schema of the order table is missing.');
    reply({status => 'failed', message => 'Could not find the schema of the order table.'});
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
    rest(8);
    if ($name eq 'import-clients' && !exists $q->{answer}) {
        reply({status => 'blocked',
               message => 'Import CSV only, or Excel too? Excel needs a new dependency.'});
    }
    say_line(exists $q->{answer} ? 'Got the answer, going on with the import.' : $plan->[1]);
    put("src/$name.txt", "Done: $name\n" . (exists $q->{answer} ? "Decision: $q->{answer}\n" : ''));
    rest(7);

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

if ($step eq 'architecture' || $step eq 'review') {
    my $late = -f 'src/date-filter.txt' && $step eq 'review' && !$q->{previousOutputs};
    say_line($step eq 'review' ? 'Going through the scenarios of the spec.' : 'Checking the module boundaries.');
    rest($step eq 'review' ? 9 : 6);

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
