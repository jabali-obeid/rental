import React from 'react';
import { Car, Ship, Zap, Users, Bike, Waves, Umbrella, Armchair, LifeBuoy, HelpCircle } from 'lucide-react';

interface Props {
  name: string;
  className?: string;
}

export const CategoryIcon: React.FC<Props> = ({ name, className = 'w-5 h-5' }) => {
  switch (name.toLowerCase()) {
    case 'car':
    case 'kartings':
    case 'karting':
      return <Car className={className} />;
    case 'ship':
    case 'kayaks':
    case 'kayak':
    case 'nautica':
      return <Ship className={className} />;
    case 'waves':
    case 'sup':
    case 'paddle':
      return <Waves className={className} />;
    case 'umbrella':
    case 'sombrilla':
      return <Umbrella className={className} />;
    case 'lifebuoy':
    case 'chaleco':
      return <LifeBuoy className={className} />;
    case 'armchair':
    case 'reposera':
      return <Armchair className={className} />;
    case 'zap':
    case 'monopatines':
    case 'monopatin':
      return <Zap className={className} />;
    case 'users':
    case 'carritos':
    case 'carrito':
      return <Users className={className} />;
    case 'bike':
    case 'bicicletas':
    case 'bici':
      return <Bike className={className} />;
    default:
      return <HelpCircle className={className} />;
  }
};
