import { BUILT_IN_PARTNERS, parsePartners } from '../data/Partners';
import { PARTNER_TIERS } from '../data/partnerTiers';
import { useSiteContent } from '../utils/useSiteContent';

/**
 * Patrocinadores e parceiros, por nível. A lista é a do painel; se a API falhar fica a cópia que vai no site.
 * Enquanto não há resposta não se mostra nenhum logótipo, para não piscar uma empresa que já foi retirada.
 * Os logótipos aparecem tal como foram enviados, num cartão branco; o nome é o texto alternativo.
 */
export default function PartnersSection() {
  const partners = useSiteContent('/content/parceiros', parsePartners, BUILT_IN_PARTNERS);

  // Sem empresas não há secção (nem título): é o que o painel diz a quem esvazia a lista.
  if (partners?.length === 0) return null;

  return (
    <section className="section section--surface home-partners" id="parceiros">
      <div className="container">
        <div className="section-heading">
          <div>
            <p className="eyebrow">&lt;SPONSORS &amp; PARCEIROS /&gt;</p>
            <h2>Quem apoia o ENEI.</h2>
          </div>
        </div>
        <div className="home-partners__tiers">
          {PARTNER_TIERS.map(({ key, label }) => {
            const companies = partners?.filter((partner) => partner.tier === key) ?? [];
            if (companies.length === 0) return null;
            return (
              <div className={`partner-tier partner-tier--${key}`} key={key}>
                <h3 className="partner-tier__label" id={`parceiros-${key}`}>
                  &lt;{label.toUpperCase()} /&gt;
                </h3>
                <ul className="partner-tier__grid" aria-labelledby={`parceiros-${key}`}>
                  {companies.map(({ name, src, width, height }) => (
                    <li className="partner-card" key={name}>
                      <img src={src} alt={name} width={width} height={height} loading="lazy" decoding="async" />
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
