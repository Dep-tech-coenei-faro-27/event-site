"""The Stripe gateway saying how much of a payment was already given back."""

import pytest

from app.domains.payments.gateway import PaymentGatewayError, RefundReadingGateway
from tests.test_stripe_refund_gateway import BASE, INTENT, REFERENCE, build, paid

GET_EXPANDED = ("GET", f"{BASE}/payment_intents/{INTENT}?expand%5B%5D=latest_charge")


def read(gateway, **extra):
    return gateway.refunded_cents(
        reference=extra.pop("reference", REFERENCE),
        provider_reference=extra.pop("provider_reference", INTENT),
    )


def test_the_gateway_can_say_what_was_given_back():
    gateway, _ = build({GET_EXPANDED: paid(latest_charge={"amount_refunded": 700})})

    assert isinstance(gateway, RefundReadingGateway)
    assert read(gateway) == 700


def test_nothing_given_back_is_zero():
    gateway, _ = build({GET_EXPANDED: paid(latest_charge={"amount_refunded": 0})})

    assert read(gateway) == 0


@pytest.mark.parametrize(
    "latest_charge", [None, "ch_1", {"id": "ch_1"}, {"amount_refunded": "0"}]
)
def test_an_answer_without_the_amount_is_not_read_as_zero(latest_charge):
    gateway, _ = build({GET_EXPANDED: paid(latest_charge=latest_charge)})

    with pytest.raises(PaymentGatewayError):
        read(gateway)


def test_the_payment_of_another_reference_is_not_read():
    gateway, _ = build(
        {
            GET_EXPANDED: paid(
                latest_charge={"amount_refunded": 0}, metadata={"reference": "ENEI-9"}
            )
        }
    )

    with pytest.raises(PaymentGatewayError):
        read(gateway)


@pytest.mark.parametrize("provider_reference", [None, "", "re_123", "not-an-intent"])
def test_it_needs_a_payment_intent_id(provider_reference):
    gateway, calls = build({})

    with pytest.raises(PaymentGatewayError):
        read(gateway, provider_reference=provider_reference)

    assert calls == []
