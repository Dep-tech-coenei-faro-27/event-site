"""The Stripe gateway giving back a part of a payment (``refund_part``)."""

import pytest

from app.domains.payments.gateway import (
    PartRefundingGateway,
    PaymentGatewayError,
    RefundOutcomeUnknownError,
    SimulatedMBWayGateway,
)
from tests.test_stripe_refund_gateway import (
    AMOUNT,
    BASE,
    INTENT,
    POST_REFUND,
    REFERENCE,
    build,
    paid,
    posts,
)

GET_EXPANDED = ("GET", f"{BASE}/payment_intents/{INTENT}?expand%5B%5D=latest_charge")
KEY = "enei-partial-7"


def charge(refunded=0):
    return {"id": "ch_1", "amount_refunded": refunded}


def part(gateway, *, refund=1000, charged=AMOUNT, key=KEY, resuming=False, **extra):
    return gateway.refund_part(
        reference=extra.pop("reference", REFERENCE),
        provider_reference=extra.pop("provider_reference", INTENT),
        charged_cents=charged,
        refund_cents=refund,
        idempotency_key=key,
        description="ENEI - Passe geral",
        resuming=resuming,
    )


def accepted(amount=1000):
    return {"id": "re_part1", "status": "succeeded", "amount": amount}


def test_it_gives_back_only_the_part_with_the_key_of_that_refund():
    gateway, calls = build(
        {GET_EXPANDED: paid(latest_charge=charge()), POST_REFUND: accepted()}
    )

    assert part(gateway) == "re_part1"

    (method, url, form, headers) = posts(calls)[0]
    assert (method, url) == POST_REFUND
    assert form["amount"] == "1000" and form["payment_intent"] == INTENT
    assert form["metadata[reference]"] == REFERENCE
    assert headers["Idempotency-Key"] == KEY


def test_two_refunds_of_the_same_payment_use_two_keys():
    gateway, calls = build(
        {
            GET_EXPANDED: [paid(latest_charge=charge()), paid(latest_charge=charge())],
            POST_REFUND: [accepted(), accepted()],
        }
    )

    part(gateway, key="enei-partial-1")
    part(gateway, key="enei-partial-2")

    assert [c[3]["Idempotency-Key"] for c in posts(calls)] == [
        "enei-partial-1",
        "enei-partial-2",
    ]


@pytest.mark.parametrize("refund", [0, -5, AMOUNT, AMOUNT + 1])
def test_a_part_is_more_than_nothing_and_less_than_all(refund):
    gateway, calls = build({})

    with pytest.raises(PaymentGatewayError):
        part(gateway, refund=refund)

    assert calls == []  # not even Stripe is asked


@pytest.mark.parametrize("provider_reference", [None, "", "not-an-intent", "re_123"])
def test_it_needs_a_payment_intent_id(provider_reference):
    gateway, calls = build({})

    with pytest.raises(PaymentGatewayError):
        part(gateway, provider_reference=provider_reference)

    assert calls == []


def test_nothing_is_refunded_for_a_payment_intent_of_another_payment():
    gateway, calls = build(
        {
            GET_EXPANDED: paid(
                latest_charge=charge(), metadata={"reference": "ENEI-0000000009"}
            )
        }
    )

    with pytest.raises(PaymentGatewayError):
        part(gateway)

    assert posts(calls) == []


@pytest.mark.parametrize(
    "intent",
    [
        {"status": "requires_payment_method"},
        {"currency": "usd"},
        {"amount_received": AMOUNT - 1},
    ],
)
def test_nothing_is_refunded_unless_paid_in_euros_for_what_was_charged(intent):
    gateway, calls = build({GET_EXPANDED: paid(latest_charge=charge(), **intent)})

    with pytest.raises(PaymentGatewayError):
        part(gateway)

    assert posts(calls) == []


def test_nothing_is_refunded_when_part_of_it_was_already_refunded_at_stripe():
    gateway, calls = build({GET_EXPANDED: paid(latest_charge=charge(500))})

    with pytest.raises(PaymentGatewayError, match="already refunded"):
        part(gateway)

    assert posts(calls) == []


LIST_REFUNDS = ("GET", f"{BASE}/refunds?payment_intent={INTENT}&limit=10")


def test_resuming_with_nothing_refunded_asks_again_with_the_same_key():
    """The request never reached Stripe, or Stripe had not made it yet."""
    gateway, calls = build(
        {GET_EXPANDED: paid(latest_charge=charge(0)), POST_REFUND: accepted()}
    )

    assert part(gateway, resuming=True) == "re_part1"

    (post,) = posts(calls)
    assert post[3]["Idempotency-Key"] == KEY


def test_resuming_when_the_money_is_already_back_never_asks_for_a_second_refund():
    """Stripe forgets an idempotency key after 24 hours: asking again would give the
    money back twice. The refund that is there is returned instead."""
    gateway, calls = build(
        {
            GET_EXPANDED: paid(latest_charge=charge(1000)),
            LIST_REFUNDS: {"data": [{**accepted(), "id": "re_old"}]},
        }
    )

    assert part(gateway, resuming=True) == "re_old"
    assert posts(calls) == []


@pytest.mark.parametrize("already", [500, 1500, 5000])
def test_resuming_when_the_payment_has_other_refunds_is_refused(already):
    gateway, calls = build({GET_EXPANDED: paid(latest_charge=charge(already))})

    with pytest.raises(PaymentGatewayError, match="other refunds"):
        part(gateway, resuming=True)

    assert posts(calls) == []


@pytest.mark.parametrize(
    "listed",
    [
        {"data": []},
        {"data": [{"id": "re_x", "status": "succeeded", "amount": 999}]},
        {"data": [{"id": "re_x", "status": "failed", "amount": 1000}]},
        {"data": "nope"},
        {},
    ],
)
def test_resuming_with_no_matching_refund_to_find_is_an_error(listed):
    gateway, calls = build(
        {GET_EXPANDED: paid(latest_charge=charge(1000)), LIST_REFUNDS: listed}
    )

    with pytest.raises(PaymentGatewayError, match="cannot be found"):
        part(gateway, resuming=True)

    assert posts(calls) == []


@pytest.mark.parametrize(
    "latest_charge", [None, "ch_1", {"id": "ch_1"}, {"amount_refunded": "0"}]
)
def test_an_answer_without_the_refunded_amount_is_not_trusted(latest_charge):
    gateway, calls = build({GET_EXPANDED: paid(latest_charge=latest_charge)})

    with pytest.raises(PaymentGatewayError):
        part(gateway)

    assert posts(calls) == []


@pytest.mark.parametrize(
    "answer",
    [
        {"status": "succeeded", "amount": 1000},
        {"id": "xx_1", "status": "succeeded", "amount": 1000},
        {"id": "re_1", "status": "failed", "amount": 1000},
        {"id": "re_1", "status": "succeeded", "amount": 999},
        {"id": "re_1", "status": "succeeded"},
    ],
)
def test_an_answer_that_is_not_the_refund_asked_for_is_an_error(answer):
    gateway, _ = build(
        {GET_EXPANDED: paid(latest_charge=charge()), POST_REFUND: answer}
    )

    with pytest.raises(PaymentGatewayError):
        part(gateway)


def test_a_refund_that_stripe_is_still_processing_counts_as_accepted():
    gateway, _ = build(
        {
            GET_EXPANDED: paid(latest_charge=charge()),
            POST_REFUND: {"id": "pyr_1", "status": "pending", "amount": 1000},
        }
    )

    assert part(gateway) == "pyr_1"


def test_the_gateways_that_can_do_it_say_so():
    gateway, _ = build({})

    assert isinstance(gateway, PartRefundingGateway)
    assert isinstance(SimulatedMBWayGateway(), PartRefundingGateway)


def test_the_simulated_gateway_moves_nothing():
    simulated = SimulatedMBWayGateway()

    assert part(simulated, key="enei-partial-3") == "SIMPART-enei-partial-3"


# --- an answer that does not say if the money went back ------------------------------


def stripe_said(status_code, code=None):
    return PaymentGatewayError(f"HTTP {status_code}", code=code, status=status_code)


@pytest.mark.parametrize("status_code", [500, 502, 503, 504, 409])
def test_a_server_error_after_asking_may_have_moved_the_money(status_code):
    gateway, _ = build(
        {
            GET_EXPANDED: paid(latest_charge=charge()),
            POST_REFUND: stripe_said(status_code),
        }
    )

    with pytest.raises(RefundOutcomeUnknownError):
        part(gateway)


@pytest.mark.parametrize(
    "error", [PaymentGatewayError("stripe unreachable"), TimeoutError()]
)
def test_a_cut_connection_after_asking_may_have_moved_the_money(error):
    gateway, _ = build({GET_EXPANDED: paid(latest_charge=charge()), POST_REFUND: error})

    with pytest.raises(RefundOutcomeUnknownError):
        part(gateway)


@pytest.mark.parametrize("status_code", [400, 402, 404, 429])
def test_a_refusal_means_nothing_was_refunded(status_code):
    gateway, _ = build(
        {
            GET_EXPANDED: paid(latest_charge=charge()),
            POST_REFUND: stripe_said(status_code),
        }
    )

    with pytest.raises(PaymentGatewayError) as raised:
        part(gateway)

    assert not isinstance(raised.value, RefundOutcomeUnknownError)


@pytest.mark.parametrize("status_name", ["failed", "canceled"])
def test_a_refund_that_failed_is_a_clear_failure(status_name):
    gateway, _ = build(
        {
            GET_EXPANDED: paid(latest_charge=charge()),
            POST_REFUND: {"id": "re_1", "status": status_name, "amount": 1000},
        }
    )

    with pytest.raises(PaymentGatewayError) as raised:
        part(gateway)

    assert not isinstance(raised.value, RefundOutcomeUnknownError)


@pytest.mark.parametrize(
    "answer",
    [
        {"status": "succeeded", "amount": 1000},
        {"id": "re_1", "status": "succeeded", "amount": 999},
        {"id": "re_1", "status": "requires_action", "amount": 1000},
    ],
)
def test_an_answer_that_cannot_be_trusted_may_still_have_moved_the_money(answer):
    gateway, _ = build(
        {GET_EXPANDED: paid(latest_charge=charge()), POST_REFUND: answer}
    )

    with pytest.raises(RefundOutcomeUnknownError):
        part(gateway)


def test_nothing_that_happens_before_asking_is_an_unknown_outcome():
    gateway, _ = build({GET_EXPANDED: stripe_said(500)})

    with pytest.raises(PaymentGatewayError) as raised:
        part(gateway)

    assert not isinstance(raised.value, RefundOutcomeUnknownError)
